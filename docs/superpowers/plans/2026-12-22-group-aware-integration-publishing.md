# Group-Aware Integration Publishing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Published integration events (MQTT and webhook) carry the device's group, and MQTT topic templates gain a `{group}` placeholder.

**Architecture:** The group label rides the existing record pipeline: the engine stamps it onto `UplinkRecord`/`Event` from the device it already loads per frame, the integration dispatcher copies it onto `integration.Event` (one marshaler, so both sinks gain the JSON field together), and the MQTT topic template substitutes it through the existing sanitizer.

**Tech Stack:** Go (module `ns`, `github.com/fieldnode/lorawan-server/ns`), React/TypeScript console.

**Spec:** `docs/superpowers/specs/2026-12-22-integration-group-publishing-design.md`

## Global Constraints

- All Go work is in the `ns` module; verify with `go build ./... && go vet ./... && go test ./...` from `ns/`.
- The engine never *reads* `Device.Group` — it only passes the label through to the recorder.
- Topic-level sanitization reuses `sanitizeTopicLevel` unchanged: `/`, `+`, `#`, space → `-`; empty → `unknown`.
- JSON field is `group` with `omitempty` (absent ≡ ungrouped).
- The repo carries unrelated uncommitted work: commit **only this feature's files, by pathspec** (`git add -- <paths> && git commit -m "..." -- <paths>`).
- Comments in this codebase state *why*, not *what*; match that voice.

## Review Focus

- A group containing `/`, `+`, `#`, or a space must never forge or empty topic levels — level count stays the template's (Task 3 render test).
- An ungrouped device publishes under `unknown` in the topic and omits `group` from the JSON body (Task 2 marshal check, Task 3 render case).
- A group set or renamed after join takes effect on the very next frame (Task 1's uplink test sets the group after joining, pinning exactly this ordering).
- Both sinks publish the identical body including `group` (existing `TestSinksShareOneEventBody`, plus Task 2's marshal assertion).
- A template without `{group}` is unaffected: no substitution, no error, group set or not (Task 3 parse/render cases on the default topic).

---

### Task 1: Engine stamps the group onto records and the join-accept event

**Files:**
- Modify: `ns/internal/engine/store.go` (`UplinkRecord` ~line 340, `Event` ~line 431)
- Modify: `ns/internal/engine/uplink.go` (the `RecordUplink(ctx, UplinkRecord{...})` literal ~line 169; `dev` is in scope from line 35)
- Modify: `ns/internal/engine/join.go` (the `EventJoinAccept` literal ~line 160; `dev` is in scope)
- Test: `ns/internal/engine/uplink_scenario_test.go`, `ns/internal/engine/join_scenario_test.go`

**Interfaces:**
- Consumes: nothing (first task).
- Produces: `engine.UplinkRecord.Group string` and `engine.Event.Group string`, both plain strings set by the engine; Task 2 reads them.

- [ ] **Step 1: Write the failing uplink scenario test** in `uplink_scenario_test.go`. Note the ordering: `env.Join()` re-provisions the device, so the group is stamped *after* joining — that is also the post-join-rename review-focus pin.

```go
func TestUplinkRecordCarriesTheDeviceGroup(t *testing.T) {
	env := testenv.New(t, nil)
	ctx := context.Background()
	devEUI := testenv.MustEUI64(t, testenv.DevEUI)

	simDev, _ := env.Join()

	// The group is set after the join, the way an operator edits it: the
	// engine re-reads the device per frame, so the next record must carry it.
	dev, err := env.Store.DeviceByDevEUI(ctx, devEUI)
	if err != nil {
		t.Fatalf("DeviceByDevEUI: %v", err)
	}
	dev.Group = "cold-chain"
	if err := env.Store.SaveDevice(ctx, dev); err != nil {
		t.Fatalf("SaveDevice: %v", err)
	}

	env.Uplink(simDev, sim.UplinkOptions{FPort: 10, Payload: []byte("19.5")}, gateway.RxWindow1)

	uplinks := env.Store.Uplinks()
	if len(uplinks) != 1 {
		t.Fatalf("recorded uplinks = %d, want 1", len(uplinks))
	}
	if uplinks[0].Group != "cold-chain" {
		t.Errorf("record group = %q, want cold-chain", uplinks[0].Group)
	}
}
```

- [ ] **Step 2: Run it to verify it fails** — `go test ./internal/engine/ -run TestUplinkRecordCarriesTheDeviceGroup` from `ns/`. Expected: compile error `uplinks[0].Group undefined`.

- [ ] **Step 3: Implement.** Add to `UplinkRecord` in `store.go`, beside `DevEUI`:

```go
// Group is the device's grouping label, copied through for the integration
// layer; the engine itself never reads it.
Group string
```

and `Group: dev.Group,` in the `UplinkRecord` literal in `uplink.go`.

- [ ] **Step 4: Run the test to verify it passes** — same command, expect PASS.

- [ ] **Step 5: Write the failing join scenario test** in `join_scenario_test.go`. It mirrors `testenv.Join`'s body because `Join` re-provisions and would wipe the group before the join-accept:

```go
func TestJoinAcceptEventCarriesTheDeviceGroup(t *testing.T) {
	env := testenv.New(t, nil)
	ctx := context.Background()

	dev := env.Provision(true)
	dev.Group = "cold-chain"
	if err := env.Store.SaveDevice(ctx, dev); err != nil {
		t.Fatalf("SaveDevice: %v", err)
	}

	simDev := sim.New(testenv.MustEUI64(t, testenv.DevEUI),
		testenv.MustEUI64(t, testenv.JoinEUI), testenv.MustKey(t, testenv.AppKey),
		env.Engine.Config().NetID)
	wire, err := simDev.NextJoinRequest()
	if err != nil {
		t.Fatalf("NextJoinRequest: %v", err)
	}
	if err := env.Engine.HandleUplink(ctx, testenv.UplinkFrame(wire,
		gateway.RxWindow1, testenv.EU868Ch0Hz, testenv.EU868DR5)); err != nil {
		t.Fatalf("HandleUplink(join): %v", err)
	}
	env.Settle()

	events := env.Store.EventsOfKind(engine.EventJoinAccept)
	if len(events) != 1 {
		t.Fatalf("join_accept events = %d, want 1", len(events))
	}
	if events[0].Group != "cold-chain" {
		t.Errorf("join event group = %q, want cold-chain", events[0].Group)
	}
}
```

- [ ] **Step 6: Run it to verify it fails** — `go test ./internal/engine/ -run TestJoinAcceptEventCarriesTheDeviceGroup`. Expected: compile error on `events[0].Group`.

- [ ] **Step 7: Implement.** Add `Group string` to `engine.Event` in `store.go`, beside `DevEUI`, with a comment naming the one constructor that sets it (join-accept; the dispatcher forwards only join-accepts, so the other constructors leave it empty harmlessly), and `Group: dev.Group,` in the `EventJoinAccept` literal in `join.go`.

- [ ] **Step 8: Run the engine suite** — `go build ./... && go vet ./... && go test ./internal/engine/` from `ns/`. Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add -- ns/internal/engine/store.go ns/internal/engine/uplink.go ns/internal/engine/join.go ns/internal/engine/uplink_scenario_test.go ns/internal/engine/join_scenario_test.go
git commit -m "Carry the device group on uplink records and join-accept events" -- ns/internal/engine/store.go ns/internal/engine/uplink.go ns/internal/engine/join.go ns/internal/engine/uplink_scenario_test.go ns/internal/engine/join_scenario_test.go
```

---

### Task 2: The published event carries the group to both sinks

**Files:**
- Modify: `ns/internal/integration/dispatcher.go` (`Event` struct ~line 62; `RecordUplink` event literal ~line 470; `RecordEvent` join literal ~line 505)
- Test: `ns/internal/integration/dispatcher_test.go`

**Interfaces:**
- Consumes: Task 1's `UplinkRecord.Group` / `engine.Event.Group`.
- Produces: `integration.Event.Group string` with `json:"group,omitempty"`; Task 3 reads `ev.Group` in `Publish`.

- [ ] **Step 1: Extend the failing tests** in `dispatcher_test.go`.
  In `TestDispatcherEventFields`, after `r.ACK = true` add `r.Group = "cold-chain"`, and after the existing field assertions add:

```go
	if ev.Group != "cold-chain" {
		t.Errorf("Group = %q, want cold-chain", ev.Group)
	}
	// The JSON tag is the public contract: present when grouped, absent —
	// not the string "unknown" — when not.
	body, err := marshalEvent(ev)
	if err != nil {
		t.Fatalf("marshalEvent: %v", err)
	}
	if !bytes.Contains(body, []byte(`"group":"cold-chain"`)) {
		t.Errorf("body = %s, want the group field", body)
	}
	ev.Group = ""
	body, err = marshalEvent(ev)
	if err != nil {
		t.Fatalf("marshalEvent: %v", err)
	}
	if bytes.Contains(body, []byte(`"group"`)) {
		t.Errorf("ungrouped body = %s, want no group field", body)
	}
```

  (add `"bytes"` to the test's imports if absent). In `TestDispatcherSkipsMACOnlyFrames`, add `Group: "cold-chain"` to the `engine.Event{Kind: engine.EventJoinAccept, ...}` literal and after the `events[1].Kind` check add:

```go
	if events[1].Group != "cold-chain" {
		t.Errorf("join event group = %q, want cold-chain", events[1].Group)
	}
```

- [ ] **Step 2: Run to verify they fail** — `go test ./internal/integration/ -run 'TestDispatcherEventFields|TestDispatcherSkipsMACOnlyFrames'` from `ns/`. Expected: compile error `ev.Group undefined` / unknown struct field.

- [ ] **Step 3: Implement** in `dispatcher.go`: add to the `Event` struct beside `DevEUI`:

```go
	// Group is the device's grouping label, empty when the device has none.
	// It lets a consumer route by use case — the MQTT topic template
	// substitutes it, and webhook bodies carry it.
	Group string `json:"group,omitempty"`
```

and `Group: r.Group,` in the `RecordUplink` event literal, `Group: ev.Group,` in the `RecordEvent` join literal.

- [ ] **Step 4: Run the integration suite** — `go build ./... && go vet ./... && go test ./internal/integration/`. Expected: PASS (`TestSinksShareOneEventBody` keeps both sinks' bodies identical, group included).

- [ ] **Step 5: Commit** (pathspec as in Task 1, files: `dispatcher.go`, `dispatcher_test.go`).

---

### Task 3: MQTT `{group}` topic placeholder

**Files:**
- Modify: `ns/internal/integration/mqtt.go` (`mqttTopic` struct ~line 108, `parseMQTTTopic` ~line 113, `render` ~line 143, `Publish` render call ~line 316, doc comments at `DefaultMQTTTopic` ~line 33 and `MQTTConfig.Topic` ~line 50)
- Test: `ns/internal/integration/mqtt_test.go`

**Interfaces:**
- Consumes: Task 2's `Event.Group`.
- Produces: `func (t mqttTopic) render(devEUI, kind, group string) string` — third argument is the raw group; sanitization happens inside.

- [ ] **Step 1: Update the failing tests** in `mqtt_test.go`.
  `TestParseMQTTTopic`: add a `group bool` field to the case struct, assert `got.group != tc.group` alongside the existing flags, and add cases:

```go
	{in: "fieldnode/{group}/{dev_eui}/{kind}", want: "fieldnode/{group}/{dev_eui}/{kind}",
		group: true, devEUI: true, kind: true},
	// A template that never mentions {group} must parse and behave exactly
	// as before, group or no group.
	{in: "fieldnode/events", want: "fieldnode/events"},
```

  `TestMQTTRenderCannotForgeTopicLevels` (template `fieldnode/{dev_eui}/{kind}`, which ignores `{group}`): add `group` to the case struct, pass it as the new third `render` argument (existing cases pass `""`), and add one case proving a hostile group changes nothing when the template has no `{group}`:

```go
	// A group is operator free text; a template that never mentions it must
	// stay immune to it.
	{"0011223344556677", "uplink", "a/b+c#d", "fieldnode/0011223344556677/uplink"},
```

  Then add a new test for a template that does use it:

```go
func TestMQTTRenderSubstitutesGroup(t *testing.T) {
	tmpl, err := parseMQTTTopic("fieldnode/{group}/{dev_eui}")
	if err != nil {
		t.Fatalf("parseMQTTTopic: %v", err)
	}
	cases := []struct{ group, want string }{
		{"cold-chain", "fieldnode/cold-chain/0011223344556677"},
		{"Plant room", "fieldnode/Plant-room/0011223344556677"},
		{"a/b+c#d", "fieldnode/a-b-c-d/0011223344556677"},
		// An ungrouped device is not a broken topic; it is "unknown", the
		// same answer the DevEUI sanitizer gives for empty.
		{"", "fieldnode/unknown/0011223344556677"},
	}
	for _, tc := range cases {
		got := tmpl.render("0011223344556677", "uplink", tc.group)
		if got != tc.want {
			t.Errorf("render(group=%q) = %q, want %q", tc.group, got, tc.want)
		}
		if n := strings.Count(got, "/"); n != 2 {
			t.Errorf("render(group=%q) = %q has %d levels, want the template's 3",
				tc.group, got, n+1)
		}
	}
}
```

- [ ] **Step 2: Run to verify failure** — `go test ./internal/integration/ -run 'TestParseMQTTTopic|TestMQTTRender'`. Expected: compile errors (`render` arity, `group` field).

- [ ] **Step 3: Implement** in `mqtt.go`: add `group bool` to `mqttTopic`; in `parseMQTTTopic` set it when the raw template contains `{group}`; change `render` to `render(devEUI, kind, group string)` substituting `{group}` with `sanitizeTopicLevel(group)` beside the existing two; pass `ev.Group` at the `Publish` call site. Update the two doc comments: `MQTTConfig.Topic` becomes "{dev_eui}, {group} and {kind} are substituted…" and the `DefaultMQTTTopic` comment's per-device routing sentence names `{dev_eui}` and `{group}`.

- [ ] **Step 4: Run the integration suite** — `go test ./internal/integration/`. Expected: PASS.

- [ ] **Step 5: Commit** (pathspec; files: `mqtt.go`, `mqtt_test.go`).

---

### Task 4: Console hint and full verification

**Files:**
- Modify: `src/features/network/panels/Integrations.tsx` (Topic field hint, ~line 314)

**Interfaces:**
- Consumes: Task 3's `{group}` placeholder.
- Produces: nothing further.

- [ ] **Step 1: Replace the hint text.** The current hint ("The device's id and the event kind are appended…") is doubly wrong now — nothing is appended, and group exists:

```tsx
              <small className="field-hint">
                {"{dev_eui}, {group} and {kind} are substituted into the topic, so a subscriber can filter by device, group or event kind."}
              </small>
```

- [ ] **Step 2: Verify the frontend** — `npm run build && npm run lint && npm run smoke` from the repo root. Expected: build succeeds, lint silent, all smoke checks pass (if a smoke check pins the old hint text, update that check to the new copy and note it in the commit message).

- [ ] **Step 3: Verify everything** — from `ns/`: `go build ./... && go vet ./... && go test -count=1 ./...`; then `sh check-stale-refs.sh`. Expected: all green, "stale references: none".

- [ ] **Step 4: Commit** (pathspec; files: `src/features/network/panels/Integrations.tsx` plus any smoke check file touched in Step 2).
