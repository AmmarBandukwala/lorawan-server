# Troubleshooting

Most questions about a device are answered by the network's own record of it:
the [event log](../01-getting-started/06-read-the-event-log.md) names the
reason for every refusal, and the reason vocabulary lives in
[`ns/internal/engine/events.go`](../../ns/internal/engine/events.go). Read
that page first.

When the question is not "what happened" but "where in the code is the
behaviour that produced this", the table below is the map. The paths are
relative to `ns/` unless they start with `src/`; every one of them is a single
function or table.

| Symptom | Start here | Then |
|---|---|---|
| A frame is rejected and the event names a reason | `internal/engine/events.go` — read what the reason means | The reason's own site: join in `engine/join.go`, data in `engine/uplink.go` |
| MIC fails on an uplink that looks correct | `lorawan/phy_security.go` `ValidateDataMIC` | Session keys: `lorawan/keys.go` `DeriveSessionKey`, then the device's join state |
| Counter is refused as replay or gap | `lorawan/fcnt.go` `FullFCnt` | `engine/uplink.go`, where the accepted counter is advanced |
| Join-accept never reaches the device | `engine/downlink.go` `joinWindows` | `gateway/semtech/send.go` `SendDownlink` — check the `tmst` it logged |
| Uplinks seen, no downlinks received | `gateway/semtech/registry.go` — has the gateway sent `PULL_DATA`? | The `tmst` vs `imme` decision in `send.go`; then TX-ACK errors in the registry |
| Downlink arrives at the wrong time | `gateway/semtech/token.go` | The `tmst`/`tmms`/`time` fallback in `receive.go` `handleRx` |
| Wrong frequency or data rate | `region/frequency.go` (rounding), then the band table | `gateway/semtech/messages.go` `DataRateIndex` for what the forwarder reported |
| Device stuck at a low data rate | `engine/adr.go` `adrDecide` — the `Reason` field explains the arithmetic | `engine/requests.go` `applyADR` for whether a request was ever sent |
| A MAC change was accepted but not applied | `engine/mac.go` — the answer handling | `engine/requests.go`, where an outstanding request becomes session state |
| Transmission refused as duty cycle or dwell | `engine/dutycycle.go` `airtimeBudget.reserve` | `region/toa.go` for the airtime it computed |
| Webhook missing events | `internal/integration/dispatcher.go` `Stats` — dropped vs failed | `dispatcher.go` `deliver`, then `webhook.go` for the attempt policy |
| API returns an unexpected status | `cmd/ns/api_responses.go` `writeEngineError` | The code's meaning: `api/internal/httpapi/errors.go` on the console side |
| Dashboard shows stale or empty panels | `src/features/network/snapshot.ts` `loadNetworkSnapshot` | `failed` in the snapshot names which section, and why |

Three symptoms that are not code faults, and are the most common ones:

- **A gateway shows Online but no devices reach it.** Presence means the
  forwarder recently sent `PULL_DATA`; it says nothing about the radio. Check
  the band matches (`NS_REGION` against `global_conf.json`) — the symptom of
  a band mismatch is silence, not an error. See
  [before you run this in production](04-before-you-run-this.md).
- **Devices appear but no traffic does.** The gateway is not reaching UDP
  6858. `http://127.0.0.1:8090/status` lists every forwarder the server has
  heard from, which establishes whether the packets are arriving at all.
- **Devices look healthy but readings are hex.** A payload formatter that
  will not compile is the least visible fault in the stack — devices join,
  report on schedule, and every frame is stored as unreadable bytes. The
  **Models** page names the broken models with the compiler's own message, and
  `curl -s localhost:8090/status | jq '.integrations.decoding.broken_models'`
  says the same thing to a script.
