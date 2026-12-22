# API overview

The application API is how anything other than the console puts devices on the
network, makes them transmit, and reads what the network recorded. The network
server serves it directly — there is no gateway bridge or intermediate broker
between a `curl` and the engine.

Every endpoint, schema, and example is machine-readable in
[`openapi.yaml`](openapi.yaml) in this folder, and rendered as the interactive
reference at the top of this section.

## Base URLs and authentication

| Endpoint | Default address | Authentication |
| --- | --- | --- |
| Application API | `http://localhost:8091` (`NS_API_ADDR`) | `Authorization: Bearer <NS_API_TOKEN>` |
| Status endpoint | `http://localhost:8090` (`NS_STATUS_ADDR`) | None — read-only, and it carries no per-device data |

The API is enabled by setting `NS_API_TOKEN` to at least 16 characters.
Without it the API is not created at all rather than left open, because it can
make a device transmit.

Two rules hold everywhere:

- **Keys go in and never come out.** No response carries an AppKey, a session
  key, or any device credential. The fields do not exist in the response
  structs, so leaking one is impossible by construction rather than by care.
- **Everything downlink-facing is asynchronous.** A class-A device listens for
  two seconds after it speaks, so a queued frame leaves in the device's next
  RX window. A `202` means queued, never transmitted — learn the outcome from
  the device's next uplink or from a webhook, not from this response.

## Errors

Every error response is the same one-object envelope:

```json
{ "error": "f_port 300 is outside 1..223" }
```

The sentence is written for the operator reading a curl response while
debugging a live link, so it names the field and the limit rather than
returning a bare code. Status codes are meant to be acted on:

| Status | Meaning |
| --- | --- |
| `400` | The request itself is wrong; the sentence names the field. |
| `401` | Missing or invalid bearer token. |
| `404` | Nothing at this address; the sentence names what is missing. |
| `409` | The request conflicts with live state — usually a downlink already queued. |
| `503` | This deployment runs with in-memory state, which cannot serve models, traffic, or integrations. The refusal is honest where an empty list would read as a quiet network. |

## Queue a downlink

```sh
# Queue a downlink for the device's next RX window.
curl -s -X POST localhost:8091/api/v1/devices/0011223344556677/downlink \
  -H "Authorization: Bearer $NS_API_TOKEN" \
  -d '{"f_port": 10, "data": "deadbeef", "confirmed": false}'

# The network's current view of the device's radio parameters.
curl -s localhost:8091/api/v1/devices/0011223344556677/session \
  -H "Authorization: Bearer $NS_API_TOKEN" | jq

# Discard the waiting frame before the next window opens.
curl -s -X DELETE localhost:8091/api/v1/devices/0011223344556677/downlink \
  -H "Authorization: Bearer $NS_API_TOKEN"
```

`data` is hex, because these payloads get copied out of datasheets and serial
traces. The session endpoint reports data rates, counters and battery — never
session keys. A battery of `255` means the device cannot report a level, not
that it is full.

## Edit a device without its keys

`PUT /api/v1/devices/{dev_eui}` is a replace, so it demands credentials again.
Since no response ever carries keys, a client that follows that rule could load
a device, change its name, and then be unable to save it. `PATCH` closes the
loop: it takes only operator-facing fields, and the read-modify-write happens
inside the process, so the keys are read from the store and written back
untouched.

```sh
# Rename and stop the network from steering this device's data rate.
curl -s -X PATCH localhost:8091/api/v1/devices/0011223344556677 \
  -H "Authorization: Bearer $NS_API_TOKEN" \
  -d '{"name": "Boiler 3", "disable_adr": true}'

# Lift a data-rate limit. -1 means "whatever the band allows"; 0 would mean DR0.
curl -s -X PATCH localhost:8091/api/v1/devices/0011223344556677 \
  -H "Authorization: Bearer $NS_API_TOKEN" -d '{"max_data_rate": -1}'
```

Every field is optional and **omitted means leave alone** — that is the whole
contract, and a client that posts the fields it did not change will quietly
re-enable ADR on a device whose name was the only thing edited.

`DELETE` removes the device **and its session**. That is the point: revoking a
device has to stop it talking, and a surviving session would let it keep
exchanging frames with keys the operator just withdrew. To pause rather than
remove, patch `enabled` to `false` instead.

## Read the event history

`GET /api/v1/events` is the trace: every join, every frame the network refused,
and the reason it refused. A session read says where a device ended up; this
says how it got there, which is the difference between a device that is slow
and a device whose frames have been failing their MIC since this morning.

```sh
# The last fifty things the network recorded.
curl -s localhost:8091/api/v1/events -H "Authorization: Bearer $NS_API_TOKEN" | jq

# One device's history, only the refusals.
curl -s "localhost:8091/api/v1/events?dev_eui=0011223344556677&kind=uplink_drop&limit=20" \
  -H "Authorization: Bearer $NS_API_TOKEN" | jq
```

`kind` is one of `join_request`, `join_accept`, `join_reject`, `uplink`,
`downlink`, `uplink_drop`, `mac`, `error`. Anything else is a 400 that lists
them, because an unrecognised kind would otherwise come back empty and read as
a quiet network. `reason` is the machine-readable vocabulary in
[`ns/internal/engine/events.go`](../../ns/internal/engine/events.go), which is
the file to read when the question is why a frame did not get through.

Two absences are load-bearing. A frame the server could not attribute to a
session is recorded with no device behind it — that is the finding — so it
appears in the unfiltered list and not in a device's own history. And `f_port`
is omitted when the event belongs to no application port: a `0` there would be
a claim about a real port, which LoRaWAN reserves for network MAC commands
keyed with NwkSKey.

The console renders the same history on its
[event log page](../01-getting-started/06-read-the-event-log.md); what the API
adds is that the same reading is scriptable.

## What goes out unasked

The network also pushes events to configured destinations without being asked —
webhooks and MQTT brokers. The shape of those payloads, the topic templates,
and the delivery policy are covered in [event payloads](02-event-payloads.md).
