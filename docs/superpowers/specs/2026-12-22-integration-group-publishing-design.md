# Group-aware integration publishing

**Date:** 2026-12-22 · **Status:** awaiting approval

## Intent and the why

Device groups in the console already describe use cases ("cold-chain", "HVAC"),
but published events carry only `dev_eui`, so a downstream consumer cannot
subscribe to one use case's devices without knowing every DevEUI in it. The
operator wants MQTT topics (and event bodies) to carry the device's group, so a
consumer subscribes to `fieldnode/{group}/{dev_eui}/up` branches per use case.

## Goals

- `group` travels with every published event (uplink and join-accept) to both
  sink kinds.
- MQTT topic templates gain a `{group}` placeholder beside `{dev_eui}` and
  `{kind}`, sanitized by the existing `sanitizeTopicLevel`.

## Non-goals

- Per-destination group filters (server-side routing) — deliberately deferred;
  consumers filter by topic wildcard or by the `group` field instead.
- Group in webhook URLs (URLs stay fixed; the body carries the field).
- Showing group in the console's traffic view.

## Constraints

- The engine never *reads* `Device.Group` (its own comments say so); it only
  passes the label through to the recorder, which stays true.
- Group is free text (≤ 60 chars, any characters), so topic levels must be
  sanitized exactly like DevEUI already is: `/`, `+`, `#`, space → `-`;
  empty → `unknown`.
- Renaming a device's group silently changes its topic — inherent, documented.

## Approaches

- **A — publish the group, filter downstream (chosen):** group rides the
  record/event, `{group}` joins the topic templates. Small, no API/UI schema
  change; consumers filter with `fieldnode/cold-chain/+/up` or the JSON field.
- **B — A plus per-destination allowlists:** real routing, but touches the
  `Destination` struct, API validation and the panel form, and a renamed group
  silently reroutes traffic. More surface than the need today.
- **C — payload field only:** honest but half the value; MQTT consumers would
  parse every message to filter.

The operator picked A.

## Design

- `engine.UplinkRecord` gains `Group`, filled from the already-loaded `dev`
  where the record is built (`ns/internal/engine/uplink.go`).
- `engine.Event` gains `Group`, set only at the join-accept construction
  (`ns/internal/engine/join.go`); the dispatcher forwards only join-accepts, so
  the other constructors leave it empty harmlessly.
- `integration.Event` gains `Group string` with `json:"group,omitempty"` — one
  marshaler, so webhook bodies and MQTT payloads gain it together.
- `parseMQTTTopic` recognizes `{group}`; `render` substitutes it through
  `sanitizeTopicLevel` (ungrouped devices publish under `unknown`).
- Docs: the `mqtt.go` template comments, and the Integrations panel's Topic
  hint — which also gets its wording corrected (placeholders are substituted,
  nothing is "appended").

## Calls left to the builder

- `omitempty` on the JSON field (absent ≡ ungrouped, matching the struct's
  existing style) — stated above as the call, not a question.
- Test placement follows the existing `ns/internal/integration` test files:
  topic parse/render cases (group substitution, sanitization, ungrouped →
  `unknown`) and event-carries-group for uplink and join paths.
