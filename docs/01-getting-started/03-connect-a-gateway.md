# Connect a gateway

No registration is required. A gateway appears in the console the moment it
talks to the network server — the first frame is the registration.

## Point the forwarder at the server

For a Semtech UDP packet forwarder, set `server_port` in `global_conf.json`
to **6858** on this host. The gateway appears in the console within about
thirty seconds: a forwarder that sends `PULL_DATA` is taken as present, and
the address it sent from is where downlinks are sent.

LoRa Basics Station gateways — MultiTech, Kerlink, or anything that speaks
LNS — connect to `ws://this-host:30001/updates` instead. The **Gateways** page
shows both endpoints, ready to copy.

![Gateways](../screenshots/gateways.png)

## Match the band

The band matters. The server records each gateway against the band it is
configured for, and a gateway aimed at a server running a different band joins
nothing. `NS_REGION` in `.env` must match the forwarder's `global_conf.json`.

## Read what a gateway is doing

The **Gateways** page reports uplinks in the last day, average RSSI and SNR,
packets seen, downlinks sent, and the transmission errors the concentrator
reported (`TOO_LATE`, `TX_COL`, `NO_GPS`).

A gateway counts as online because it recently sent `PULL_DATA`. That is
presence, not health — a forwarder with a broken RF chain still sends
`PULL_DATA` — which is why the radio counters are shown alongside the status
indicator rather than behind it. Rows under **Registered, never heard from**
are inventory entries no gateway has ever claimed; a live gateway nobody named
is shown by its EUI.

You have connected a gateway when its card shows **Online** with packets
counting up. Next: [register a device](04-register-a-device.md).
