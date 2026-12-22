// Package engine is the Fieldnode network-server core. It consumes gateway
// uplinks, maintains device sessions, applies the LoRaWAN 1.0.3 MAC behaviour
// and emits scheduled downlinks.
//
// The package deliberately has no database, transport or HTTP dependency: state
// lives behind the DeviceRepo / SessionRepo / Recorder interfaces and radio I/O
// behind the Gateway port. That is what makes the whole join/uplink/downlink
// flow testable in a single process with a simulated device.
//
// The ambiguous cases the specification leaves open — frame-counter semantics,
// join-nonce handling, RX-window planning — are resolved the way widely
// deployed servers resolve them, so ordinary devices and gateways work without
// per-vendor special cases. THIRD_PARTY_NOTICES.md records what was consulted.
package engine

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/fieldnode/lorawan-server/ns/internal/gateway"
	"github.com/fieldnode/lorawan-server/ns/internal/lorawan"
	"github.com/fieldnode/lorawan-server/ns/internal/region"
)

// ErrNotFound is returned by repositories when a device or session does not
// exist. Callers compare with errors.Is.
var ErrNotFound = errors.New("engine: not found")

// UseRegionDefault marks a device setting that falls back to the regional
// default instead of an explicit value.
const UseRegionDefault = -1

// Device is the provisioning record of an end-device: what the NS needs to
// authenticate it and to respect its capabilities. It covers the credentials, the
// radio limits and the RX-parameter overrides a device profile has to carry.
type Device struct {
	DevEUI  lorawan.EUI64
	JoinEUI lorawan.EUI64
	Name    string
	// Group is the dashboard's grouping label. The engine never reads it; it
	// lives on the device row so a device has one home rather than being split
	// between a protocol table and a dashboard table.
	Group string

	// ModelID names the device model this device is an instance of, and through
	// it the payload formatter used to decode its uplinks. Empty means no model:
	// the device still reports and its raw payload still ships, it simply is not
	// decoded. The engine does not read this -- decoding happens in the
	// integration layer -- so a wrong or missing model can never affect the
	// protocol path.
	ModelID string

	Enabled bool

	// OTAA selects activation mode. When true the device joins with AppKey;
	// when false the ABP fields below must be populated.
	OTAA   bool
	AppKey lorawan.AES128Key

	// ABP credentials (only used when OTAA is false).
	DevAddr lorawan.DevAddr
	NwkSKey lorawan.AES128Key
	AppSKey lorawan.AES128Key

	// OTAA replay state, maintained by the join server.
	//
	// NextJoinNonce is handed out on the next join and increases by one per
	// join, which is what lets a device detect a replayed join-accept
	// (LoRaWAN 1.0.3 chapter 5.2). UsedDevNonces records every accepted
	// DevNonce per JoinEUI so a replayed join-request is refused.
	NextJoinNonce uint32
	UsedDevNonces map[lorawan.EUI64][]uint16

	// Capabilities. UseRegionDefault means "no device-specific limit".
	MaxDataRate int
	MinDataRate int
	MaxTxPower  int

	// DisableADR opts this device out of adaptive data-rate control. It is
	// phrased negatively so the zero value — and every device stored before
	// ADR existed — keeps ADR enabled, which is the LoRaWAN default.
	//
	// A device must also set FCtrl.ADR in its uplinks; a device that clears the
	// bit has decided to keep its own data rate and the server respects that.
	DisableADR bool

	// Overrides of the regional RX parameters. Rx1Delay 0 and
	// Rx2FrequencyHz 0 mean "use the region default"; Rx2DataRate uses
	// UseRegionDefault.
	Rx1Delay       int
	Rx2DataRate    int
	Rx2FrequencyHz uint32

	SupportsClassC bool

	// Attributes is operator-defined context — what the device is for, which
	// line or room it belongs to. The engine never reads it. Keys are
	// normalised by NormalizeAttributes, and nil means "none" rather than the
	// empty map, so the API can omit the field.
	Attributes map[string]string

	// Location is where the device is installed. nil means no position has been
	// recorded, which is a different fact from a position at 0,0.
	Location *Location
}

// NewOTAADevice returns an enabled OTAA device with regional defaults.
func NewOTAADevice(devEUI, joinEUI lorawan.EUI64, appKey lorawan.AES128Key) *Device {
	return &Device{
		DevEUI:      devEUI,
		JoinEUI:     joinEUI,
		Enabled:     true,
		OTAA:        true,
		AppKey:      appKey,
		MaxDataRate: UseRegionDefault,
		MinDataRate: UseRegionDefault,
		MaxTxPower:  UseRegionDefault,
		Rx2DataRate: UseRegionDefault,
	}
}

// NewABPDevice returns an enabled activation-by-personalisation device.
func NewABPDevice(devEUI, joinEUI lorawan.EUI64, devAddr lorawan.DevAddr, nwkSKey, appSKey lorawan.AES128Key) *Device {
	d := NewOTAADevice(devEUI, joinEUI, lorawan.AES128Key{})
	d.OTAA = false
	d.DevAddr = devAddr
	d.NwkSKey = nwkSKey
	d.AppSKey = appSKey
	return d
}

// DevNonceUsed reports whether a join-request with this DevNonce was already
// accepted for the given JoinEUI (LoRaWAN 1.0.3 chapter 6.2.4).
func (d *Device) DevNonceUsed(joinEUI lorawan.EUI64, devNonce uint16) bool {
	for _, n := range d.UsedDevNonces[joinEUI] {
		if n == devNonce {
			return true
		}
	}
	return false
}

// MarkDevNonceUsed records a DevNonce as consumed.
func (d *Device) MarkDevNonceUsed(joinEUI lorawan.EUI64, devNonce uint16) {
	if d.UsedDevNonces == nil {
		d.UsedDevNonces = map[lorawan.EUI64][]uint16{}
	}
	d.UsedDevNonces[joinEUI] = append(d.UsedDevNonces[joinEUI], devNonce)
}

// PendingDownlink is a downlink waiting for the next RX window. FRMPayload is
// kept in plaintext; encryption happens when the frame is built so a
// re-transmission can reuse the same frame counter.
type PendingDownlink struct {
	// FCntDown is 0 until the frame has actually been transmitted; a value
	// equal to Session.FCntDown means "already sent, not yet acknowledged"
	// and is retransmitted with the same counter.
	FCntDown    uint32
	FPort       *byte
	FRMPayload  []byte
	MACCommands lorawan.MACCommandSet
	// Confirmed requests a confirmed downlink, i.e. the device must answer
	// with a confirmed uplink.
	Confirmed bool
	CreatedAt time.Time
	Attempts  int
}

// ADRRequest is an outstanding LinkADRReq.
//
// The channel mask travels with it because the request has to be re-sent until
// the device answers, and re-sending the mask that was current when the decision
// was made is the only version the device can make sense of.
type ADRRequest struct {
	DataRate   int
	TxPower    int
	NbTrans    int
	ChMask     uint16
	ChMaskCntl byte
}

// payload renders the request as the on-air LinkADRReq payload.
func (r ADRRequest) payload() lorawan.LinkADRReqPayload {
	return lorawan.LinkADRReqPayload{
		DataRate:   byte(r.DataRate),
		TxPower:    byte(r.TxPower),
		ChMask:     r.ChMask,
		ChMaskCntl: r.ChMaskCntl,
		NbRep:      byte(r.NbTrans),
	}
}

// RX2Request is an outstanding RXParamSetupReq.
type RX2Request struct {
	FrequencyHz uint32
	DataRate    int
}

// Session is the LoRaWAN device session: keys, counters and MAC state.
type Session struct {
	DevEUI  lorawan.EUI64
	DevAddr lorawan.DevAddr

	NwkSKey lorawan.AES128Key
	AppSKey lorawan.AES128Key
	// KeyEpoch increments on every (re)join so stored uplinks can be tied to
	// the session that produced them.
	KeyEpoch uint32

	// FCntUp is the *next expected* uplink counter: after accepting counter N
	// the session stores N+1.
	FCntUp uint32
	// FCntDown is the last used downlink counter; 0 means none sent yet.
	FCntDown uint32
	// AFCntDown is the uplink counter of the frame that carried FCtrl.ACK —
	// it records when a device acknowledged, not which downlink it
	// acknowledged.
	AFCntDown uint32

	// MAC / RF state.
	DataRate       int
	TxPower        int
	NbTrans        int
	Rx1Delay       int
	Rx1DROffset    int
	Rx2DataRate    int
	Rx2FrequencyHz uint32
	Region         string

	// AwaitingLinkADRAns records that a LinkADRReq was sent, so the next
	// LinkADRAns belongs to it.
	AwaitingLinkADRAns bool
	// PendingADR holds the parameters of the LinkADRReq the device has not
	// answered yet. They only become session state once the device
	// acknowledges, so the server never believes the device is running a
	// data-rate it refused.
	PendingADR *ADRRequest
	// PendingRX2 holds an outstanding RXParamSetupReq.
	PendingRX2 *RX2Request

	// Radio metadata of the last accepted uplink.
	LastUplinkAt      time.Time
	LastDownlinkAt    time.Time
	LastRSSI          float64
	LastSNR           float64
	LastGatewayID     lorawan.EUI64
	LastFrequencyHz   uint32
	LastDataRateIndex int

	// Device status reported by DevStatusAns.
	HasDeviceStatus bool
	Battery         byte
	Margin          int8

	// --- ADR, channel plan and outstanding MAC requests ---------------------

	// UplinkHistory holds the last ADRHistorySize accepted uplinks with the SNR
	// the network measured, oldest first. ADR decides on this window.
	UplinkHistory []UplinkHistoryItem

	// ChannelMask is the device's enabled uplink channels, index-aligned with
	// the band's channel list. nil means "band defaults", which keeps sessions
	// written before channel management existed from needing a migration.
	ChannelMask region.ChannelMask

	// UserChannels are the dynamic channels this device was told to add with
	// NewChannelReq, keyed by channel index. They belong to the device, not to
	// the band: sharing them between devices would let one device's plan steer
	// another's data rate. See region.WithUserChannels.
	UserChannels map[int]region.Channel

	// ADRAckCnt counts accepted uplinks since the last LinkADRReq went out.
	// RP002 gives the device a counter that makes it fall back to a lower data
	// rate when the network stops answering; sending a LinkADRReq — even one
	// that changes nothing — resets it.
	ADRAckCnt int

	// LinkADRRetries counts retransmissions of an unanswered LinkADRReq. RP002
	// caps the attempt at 32; past that the server stops asking instead of
	// spending every downlink on a request this device will not answer.
	LinkADRRetries int

	// LastADRBit is the FCtrl.ADR bit of the last accepted uplink: the device
	// telling us whether it is currently following ADR.
	LastADRBit bool

	// Outstanding requests. Each is attached to outgoing downlinks until the
	// matching answer arrives, then applied. They are separate from Pending,
	// which is the application's downlink queue: a device that is told to change
	// its radio settings must be told again if the frame is lost, while an
	// application payload is queued exactly once.
	PendingDutyCycle *DutyCycleRequest
	PendingTXParams  *TXParamsRequest
	PendingRX1Delay  *RX1DelayRequest
	PendingChannel   *ChannelRequest

	// Radio restrictions the device has accepted, recorded from the answers
	// above. They are persisted and reported; transmission planning still
	// enforces only the band's own limits, not these per-device caps.
	// DutyCycle 0 means "no restriction beyond the band's own".
	DutyCycle        float64
	MaxEIRPIndex     int
	UplinkDwell400   bool
	DownlinkDwell400 bool

	Pending *PendingDownlink
}

// DutyCycleRequest is an outstanding DutyCycleReq. The index is the RP002
// duty-cycle table index, not a percentage.
type DutyCycleRequest struct {
	MaxDutyCycleIndex int `json:"max_duty_cycle_index"`
}

// TXParamsRequest is an outstanding TXParamSetupReq: the dwell-time and max
// EIRP settings of the band.
type TXParamsRequest struct {
	UplinkDwell400   bool `json:"uplink_dwell_400ms"`
	DownlinkDwell400 bool `json:"downlink_dwell_400ms"`
	MaxEIRPIndex     int  `json:"max_eirp_index"`
}

// RX1DelayRequest is an outstanding RXTimingSetupReq.
type RX1DelayRequest struct {
	DelaySeconds int `json:"delay_seconds"`
}

// ChannelRequest is an outstanding NewChannelReq: a user channel the device is
// being asked to add or modify.
type ChannelRequest struct {
	Index       int    `json:"index"`
	FrequencyHz uint32 `json:"frequency_hz"`
	MinDataRate int    `json:"min_data_rate"`
	MaxDataRate int    `json:"max_data_rate"`
}

// UplinkRecord is an accepted uplink as handed to storage.
type UplinkRecord struct {
	At      time.Time
	DevEUI  lorawan.EUI64
	DevAddr lorawan.DevAddr
	// Group is the device's grouping label, copied through for the integration
	// layer; the engine itself never reads it.
	Group          string
	KeyEpoch       uint32
	FCntUp         uint32
	FPort          int // -1 when the frame carries no FPort
	FRMPayload     []byte
	RawPHYPayload  []byte
	GatewayID      lorawan.EUI64
	FrequencyHz    uint32
	DataRateIndex  int
	RSSI           float64
	SNR            float64
	Confirmed      bool
	Retransmission bool

	// ACK is FCtrl.ACK of this frame: the device confirming a pending
	// downlink; the session's AFCntDown records the uplink counter of the
	// frame that carried the bit. Integrations report it so a consumer can
	// learn that a confirmed downlink landed without polling the session.
	ACK bool

	// Decoded is the payload formatter's reading of FRMPayload, and DecodeError
	// is why it refused. Both are filled by the integration layer before the
	// record reaches storage, and neither is authoritative: the raw payload above
	// is what the network heard.
	//
	// The three states are distinct on purpose. Decoded and DecodeError both nil
	// means no formatter is configured; DecodeError set means one was configured
	// and rejected this frame. Collapsing them would hide the only symptom of a
	// device sending a malformed frame behind "nobody has a decoder".
	Decoded     map[string]any
	DecodeError string

	// Receptions holds every gateway that heard this frame, the chosen one
	// first. Coverage is a property of the network rather than of the one
	// gateway that happened to win, and it is the only evidence a deployment has
	// of where a device is actually reachable from.
	Receptions []UplinkReception
}

// UplinkReception is one gateway's record of hearing a frame. It carries the
// measurement, not the transport timing token, which is meaningless once the
// frame has been answered.
type UplinkReception struct {
	GatewayID     lorawan.EUI64
	FrequencyHz   uint32
	DataRateIndex int
	RSSI          float64
	SNR           float64
	ReceivedAt    time.Time
}

// uplinkReceptions projects the transport's receptions onto the storage shape.
func uplinkReceptions(frame gateway.UplinkFrame) []UplinkReception {
	receptions := frame.AllReceptions()
	out := make([]UplinkReception, 0, len(receptions))
	for _, r := range receptions {
		out = append(out, UplinkReception{
			GatewayID:     r.GatewayID,
			FrequencyHz:   r.FrequencyHz,
			DataRateIndex: r.DataRateIndex,
			RSSI:          r.RSSI,
			SNR:           r.SNR,
			ReceivedAt:    r.ReceivedAt,
		})
	}
	return out
}

// DownlinkRecord is a scheduled downlink as handed to storage.
type DownlinkRecord struct {
	At            time.Time
	DevEUI        lorawan.EUI64
	DevAddr       lorawan.DevAddr
	GatewayID     lorawan.EUI64
	Window        string
	FrequencyHz   uint32
	DataRateIndex int
	TxPowerdBm    int8
	FCntDown      uint32
	FPort         int // -1 when the frame carries no FPort
	FRMPayload    []byte
	RawPHYPayload []byte
	ACK           bool
}

// Event kinds and reasons are in events.go, next to their documentation.

// Event is a trace entry surfaced in the Fieldnode dashboard.
type Event struct {
	At        time.Time
	Kind      string
	Reason    string
	Detail    string
	DevEUI    lorawan.EUI64
	DevAddr   lorawan.DevAddr
	GatewayID lorawan.EUI64
	FCntUp    uint32

	// Group is the device's grouping label. Only the join-accept constructor
	// sets it: it exists for the integration layer, which forwards nothing but
	// join-accepts from this type, so every other constructor leaves it empty
	// harmlessly.
	Group string

	// FPort is the application port the event belongs to, or nil when it belongs
	// to none: a join, a MAC exchange, or a frame that never parsed far enough to
	// have one.
	//
	// A pointer where UplinkRecord and DownlinkRecord use -1, and the difference
	// is the number of constructors. Those two are built in one place each, which
	// always sets the sentinel. An Event is built in twenty-six, and the zero value
	// of an int is 0 — a real LoRaWAN port with a real meaning, network MAC commands
	// keyed with NwkSKey. So every constructor that left the field alone was
	// recording an assertion about a port the frame never carried. Nil makes the
	// unset case the zero value instead of a mistake.
	FPort *int
}

// DeviceRepo stores device provisioning records.
type DeviceRepo interface {
	DeviceByDevEUI(ctx context.Context, devEUI lorawan.EUI64) (*Device, error)
	SaveDevice(ctx context.Context, d *Device) error

	// ListDevices returns the whole inventory, ordered by DevEUI. It exists for
	// the provisioning API and the operator's screens; see the Postgres
	// implementation for the size assumption behind the unbounded read.
	ListDevices(ctx context.Context) ([]*Device, error)

	// DeleteDevice removes a device and, with it, its session. Revoking a device
	// has to stop it talking, and a surviving session would let it keep doing
	// exactly that with keys the operator just withdrew.
	DeleteDevice(ctx context.Context, devEUI lorawan.EUI64) error
}

// SessionRepo stores device sessions.
type SessionRepo interface {
	SessionByDevAddr(ctx context.Context, devAddr lorawan.DevAddr) (*Session, error)
	SessionByDevEUI(ctx context.Context, devEUI lorawan.EUI64) (*Session, error)
	SaveSession(ctx context.Context, s *Session) error
	DeleteSession(ctx context.Context, devEUI lorawan.EUI64) error
}

// Recorder persists accepted traffic and engine events.
type Recorder interface {
	RecordUplink(ctx context.Context, r UplinkRecord) error
	RecordDownlink(ctx context.Context, r DownlinkRecord) error
	RecordEvent(ctx context.Context, e Event) error
}

// DeviceModel is the shape shared by every device of one kind: what it is, and
// how to decode what it sends.
//
// CodecScript is vendor-supplied code. It is executed by internal/codec under a
// deadline, with no I/O available, and it is not trusted.
type DeviceModel struct {
	ModelID     string
	Name        string
	Description string
	CodecKind   string
	CodecScript string

	CreatedAt time.Time
	UpdatedAt time.Time
}

// ModelRepo persists device models. Optional on Store: a deployment that only
// ever ships raw payloads needs none of it.
type ModelRepo interface {
	ListModels(ctx context.Context) ([]*DeviceModel, error)
	ModelByID(ctx context.Context, modelID string) (*DeviceModel, error)
	SaveModel(ctx context.Context, m *DeviceModel) error
	DeleteModel(ctx context.Context, modelID string) error
}

// Store bundles the persistence ports: the three required ones first, then
// the optional ones.
type Store struct {
	Devices  DeviceRepo
	Sessions SessionRepo
	Recorder Recorder

	// Models persists device models and their payload formatters. Optional: a
	// deployment that ships raw payloads needs no formatter.
	Models ModelRepo

	// Airtime persists the duty-cycle ledger. Optional: with the in-memory store
	// there is nothing to persist to, and a single process holding the whole
	// window in memory is already correct.
	Airtime AirtimeRepo

	// Seen is the frame de-duplication book, shared across processes when one
	// gateway feeds more than one network-server instance. Optional for the same
	// reason as Airtime.
	Seen SeenRepo
}

// AirtimeRepo persists the duty-cycle ledger across restarts and, when two
// servers share a gateway, across processes.
//
// SaveAirtime writes the ledger as it currently stands and must be idempotent,
// because the same booking is written on every flush until it ages out. The
// window is passed in rather than configured on the store: it is the engine's
// setting, and a store that kept its own copy could disagree with the engine
// about what still counts.
type AirtimeRepo interface {
	SaveAirtime(ctx context.Context, records []AirtimeRecord, window time.Duration) error
	LoadAirtime(ctx context.Context, window time.Duration) ([]AirtimeRecord, error)
}

// SeenRepo answers "has any process handled this frame recently?" and claims it
// if not.
//
// The claim must be atomic: two instances receiving the same radio frame at the
// same moment is the normal case, not a race worth losing, and a check-then-write
// would let both answer with a join-accept.
type SeenRepo interface {
	ClaimFrame(ctx context.Context, key string, window time.Duration) (bool, error)
}

// Validate reports a missing port so misconfiguration fails at startup rather
// than on the first uplink.
func (s Store) Validate() error {
	if s.Devices == nil {
		return fmt.Errorf("engine: Store.Devices is nil")
	}
	if s.Sessions == nil {
		return fmt.Errorf("engine: Store.Sessions is nil")
	}
	if s.Recorder == nil {
		return fmt.Errorf("engine: Store.Recorder is nil")
	}
	return nil
}
