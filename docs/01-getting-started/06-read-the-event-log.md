# Read the event log

The **Events** page is the network's own log, newest first. It turns "this
device is offline" into "this device's last frame was refused because its
frame counter jumped" — the first is an observation, the second is actionable.

![The network event log](../screenshots/events.png)

Every join, uplink, downlink and MAC exchange is recorded, along with every
frame the network refused and the reason it refused. Refusals are the reason
the page exists: a dropped frame is otherwise invisible, because the device
simply stops appearing in the readings and looks idle rather than broken.

## Read the reasons

Reasons are precise, and several describe the network operating correctly
rather than failing:

| Reason | Meaning |
| --- | --- |
| `duplicate_frame` | Two gateways received the same frame and one was discarded. Expected behaviour. |
| `duty_cycle_denied` | The band's legal airtime budget had no capacity remaining. A regulatory refusal, not a fault; the detail states when capacity is available again. |
| `adr_keepalive` | A LinkADRReq that deliberately changes nothing, preventing the device from falling back to a slower data rate. |
| `f_cnt_gap_too_large` | Frames were lost, or the device restarted its counter while the network retained the session. |
| `uplink_mic_failed` | The device and the network hold different session keys — usually a join-accept the device never received. |
| `no_rx_window_available` | No gateway could respond. Typically a forwarder that has never sent `PULL_DATA`, leaving no address to reply to. |

The full vocabulary lives in
[`ns/internal/engine/events.go`](../../ns/internal/engine/events.go), once,
with what each value means. It is the first file to read when the question is
why a frame did not get through.

## Query the same history over the API

The same history is available over the application API, which is what makes it
scriptable and what the agent integration reads:

```sh
# The last fifty things the network recorded.
curl -H "Authorization: Bearer $NS_API_TOKEN" http://127.0.0.1:8091/api/v1/events

# One device's history, only the refusals.
curl -H "Authorization: Bearer $NS_API_TOKEN" \
  "http://127.0.0.1:8091/api/v1/events?dev_eui=0011223344556677&kind=uplink_drop"
```

The endpoint, its filters, and every event kind are documented in the
[API overview](../02-api/01-overview.md).
