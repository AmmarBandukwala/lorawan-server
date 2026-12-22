package testenv

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/fieldnode/lorawan-server/ns/internal/engine"
	"github.com/fieldnode/lorawan-server/ns/internal/lorawan"
	"github.com/fieldnode/lorawan-server/ns/internal/region"
)

// SharedState is what two engine instances must share to behave like one
// network rather than two that happen to hear the same radio.
type SharedState struct {
	// Seen is the frame de-duplication book. Two instances fed by one gateway
	// each receive the same frame; only one may answer it.
	Seen engine.SeenRepo
	// Airtime is the duty-cycle ledger. Sharing it makes the two instances'
	// combined transmissions add up, which is what compliance requires.
	Airtime engine.AirtimeRepo
}

// NewShared builds an engine with its own device and session store but a
// caller-supplied shared book.
//
// It exists so a test can stand up two engines against one gateway and assert
// they answer a frame once, which is the property a single-instance test cannot
// observe at all. Each engine keeps its own sessions: sharing those would be a
// different, larger change.
func NewShared(t *testing.T, shared SharedState, mutate func(*engine.Config)) *Env {
	t.Helper()

	store := engine.NewMemStore()
	st := store.Store()
	st.Seen = shared.Seen
	st.Airtime = shared.Airtime
	return newOnStore(t, store, st, mutate)
}

// newOnStore is the shared construction path behind New and NewShared.
func newOnStore(t *testing.T, store *engine.MemStore, st engine.Store,
	mutate func(*engine.Config)) *Env {

	return buildEnv(t, store, st, mutate, nil)
}

// SharedSeen is an in-memory de-duplication book that several engines can point
// at, standing in for the Postgres table in a test of multi-instance behaviour.
//
// It implements the same window semantics as the real one: a claim succeeds when
// the key is new or has aged out.
type SharedSeen struct {
	mu   sync.Mutex
	seen map[string]time.Time
}

// NewSharedSeen returns an empty book.
func NewSharedSeen() *SharedSeen {
	return &SharedSeen{seen: map[string]time.Time{}}
}

// ClaimFrame implements engine.SeenRepo.
func (s *SharedSeen) ClaimFrame(_ context.Context, key string, window time.Duration) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()
	if at, ok := s.seen[key]; ok && now.Sub(at) < window {
		return false, nil
	}
	s.seen[key] = now
	return true, nil
}

// Claims reports how many frames are held, for assertions about the book itself.
func (s *SharedSeen) Claims() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.seen)
}

// --- parsers that fail the test instead of returning an error -----------------
//
// Every test needs these. A test that ignores a parse error is a test that has
// quietly stopped testing anything, so these stop the run.

// MustNetID parses a NetID or fails the test, so fixtures read as literals.
func MustNetID(t *testing.T, s string) lorawan.NetID {
	t.Helper()
	n, err := lorawan.ParseNetID(s)
	if err != nil {
		t.Fatalf("ParseNetID(%q): %v", s, err)
	}
	return n
}

// MustEUI64 parses a 64-bit identifier or fails the test.
func MustEUI64(t *testing.T, s string) lorawan.EUI64 {
	t.Helper()
	e, err := lorawan.ParseEUI64(s)
	if err != nil {
		t.Fatalf("ParseEUI64(%q): %v", s, err)
	}
	return e
}

// MustKey parses a 128-bit key or fails the test.
func MustKey(t *testing.T, s string) lorawan.AES128Key {
	t.Helper()
	k, err := lorawan.ParseAES128Key(s)
	if err != nil {
		t.Fatalf("ParseAES128Key(%q): %v", s, err)
	}
	return k
}

// MustDevAddr parses a device address or fails the test.
func MustDevAddr(t *testing.T, s string) lorawan.DevAddr {
	t.Helper()
	a, err := lorawan.ParseDevAddr(s)
	if err != nil {
		t.Fatalf("ParseDevAddr(%q): %v", s, err)
	}
	return a
}

// MustRegion loads a band plan, failing the test on an unknown name.
func MustRegion(t *testing.T, name string) region.Region {
	t.Helper()
	r, err := region.New(name)
	if err != nil {
		t.Fatalf("region.New(%q): %v", name, err)
	}
	return r
}

// MustEUI64Static is the form without a *testing.T, for package-level fixtures.
// It panics, which is right: a malformed constant is a bug in the test file, and
// it should surface before any assertion runs.
func MustEUI64Static(s string) lorawan.EUI64 {
	e, err := lorawan.ParseEUI64(s)
	if err != nil {
		panic("testenv: bad EUI64 constant " + s + ": " + err.Error())
	}
	return e
}
