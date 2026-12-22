# Event payloads

The network pushes events to configured destinations — webhooks and MQTT
brokers, managed under **Integrations** or configured through environment
variables — without being asked. This page documents what one of those events
looks like and how delivery behaves, so a consumer can be written against it.

## The event object

Every destination receives the same JSON object, one per event:

```json
{
  "kind": "uplink",
  "dev_eui": "0011223344556677",
  "dev_addr": "2601A2B3",
  "group": "Cooling",
  "received_at": "2026-03-02T09:14:22.481Z",
  "f_cnt_up": 4117,
  "f_port": 2,
  "data": "AfU=",
  "raw_payload": "40A2012680000201F5",
  "gateway_id": "AA55555555555555",
  "frequency_hz": 868100000,
  "data_rate_index": 5,
  "rssi": -97,
  "snr": 8.5,
  "decoded": { "temperature": 50.1 }
}
```

| Field | Notes |
| --- | --- |
| `kind` | `join_accept`, `uplink`, `downlink`, `uplink_drop`, `mac`, `error`, or `integration_test` from the test button. |
| `dev_eui`, `dev_addr` | The device the event belongs to. Absent when the frame could not be attributed to a session — that absence is the finding. |
| `group` | The device's grouping label, **omitted when the device has none**. Lets a consumer route by use case. |
| `received_at` | When the network heard the frame, as a timestamp rather than a relative string: a queued or proxied event has to stay interpretable. |
| `f_cnt_up`, `f_port` | Frame counter and port. `f_port` is omitted for joins and MAC exchanges. |
| `data` | The decrypted application payload, base64 — JSON has no byte type. |
| `raw_payload` | The whole frame as hex, for consumers that verify or replay frames themselves. |
| `retransmission`, `acknowledged` | Present when true. |
| `gateway_id`, `frequency_hz`, `data_rate_index`, `rssi`, `snr` | Radio metadata, for coverage mapping and for debugging a device that reports a link problem. |
| `decoded` | The device model's payload formatter reading of `data`. |
| `decode_error` | Why the formatter refused this frame. |

`decoded` and `decode_error` are both absent when no formatter is configured —
a consumer should treat that as "decode this yourself" rather than as a device
fault. `data` stays present regardless: the formatter is vendor code, and a
consumer that disagrees with its interpretation still has the bytes to do
better.

## MQTT delivery

Each destination has a topic template with three placeholders:

| Placeholder | Renders as |
| --- | --- |
| `{dev_eui}` | The device's DevEUI. |
| `{kind}` | The event kind. |
| `{group}` | The device's group, or `unknown` when it has none. |

A template of `fieldnode/{group}/{dev_eui}/{kind}` sends a cooling-tank uplink
to `fieldnode/Cooling/0011223344556677/uplink`, and an ungrouped device's to
`fieldnode/unknown/0011223344556677/uplink`.

Every substituted value is sanitized so it cannot forge extra levels in the
topic tree: `/`, `+`, `#` and spaces become `-`, and an empty value becomes
`unknown`. A group named `Plant room` therefore renders as `Plant-room`.

A broker that cannot be reached does not stop the network server from
starting: the client keeps retrying in the background and delivery gaps are
reported through the counters on `/status` and the `connected` flag on the
integration.

## Webhook delivery

Each webhook destination receives one `POST` per event with
`Content-Type: application/json` and, when a secret is stored,
`Authorization: Bearer <secret>`. Destinations configured through
`NS_WEBHOOK_URLS` share the single `NS_WEBHOOK_TOKEN` instead.

Delivery retries transport failures and server-side (5xx) status codes: three
attempts by default, one second of backoff between them, five seconds per
attempt. **4xx responses are not retried**, because a receiver that rejects an
event does not want it three times.

Delivery runs on its own workers behind a buffer, never on the radio path: a
dead application endpoint cannot take the network server down. When the buffer
fills, events are dropped and counted rather than blocking uplink handling —
so the dispatcher counters on `/status` are the place to look, and a growing
`dropped` count is the signal that a receiver is too slow.

## Testing a destination before trusting it

`POST /api/v1/integrations/{id}/test` sends one probe event
(`kind: integration_test`) through a sink built fresh from the stored row, so
the answer reflects what is saved now. A failed test is still `200` with
`ok: false` — the request succeeded; the destination did not. The console's
**Integrations** page exposes the same call as a test button.

The console's [event log page](../01-getting-started/06-read-the-event-log.md)
shows the same events as the network recorded them, which is the quickest way
to tell "the network saw it" from "the destination received it".
