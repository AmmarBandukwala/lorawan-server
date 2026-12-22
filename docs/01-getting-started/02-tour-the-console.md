# Tour the Console

The console is one page per question you ask about the network. This tour
walks each screen once, in the order you will probably need them.

## Network Overview

The landing page answers "is the network fine" at a glance: device and gateway
counts, uplinks in the last 24 hours, queued and sent downlinks, and the
network server's own identity — band, NetID, uptime — so you can provision a
device against the values the server is actually running.

![The network overview](../screenshots/overview.png)

## Devices

The device inventory with its filters: search by name or DevEUI, filter by
state, and group devices by site or use case. **Add device** provisions a new
device — see [Register a device](04-register-a-device.md).

![The device inventory](../screenshots/devices.png)

Opening a device shows the network's current view of it: session and frame
counters, data rate and TX power, ADR state, last RSSI and SNR, battery and
link margin when the device reports them, any queued downlink, and its stored
readings.

![A device's session, readings and downlink composer](../screenshots/device-detail.png)

## Gateways

What to point a gateway at, and what each gateway is doing. Both transports
are shown with their endpoints; the radio counters next to each card separate
"it is talking to us" from "its radio is working". See
[Connect a gateway](03-connect-a-gateway.md).

![Gateway presence and radio health](../screenshots/gateways.png)

## Events

Every join, frame, and refusal the network recorded, newest first, with the
machine-readable reason for every refusal. This is the page that turns "this
device is offline" into something actionable — see
[Read the event log](06-read-the-event-log.md).

![The network event log](../screenshots/events.png)

## Models

Device models and their payload formatters: the editor, the test bench, and
the report of which formatters are actually decoding frames. See
[Decode payloads with a device model](05-decode-payloads.md).

![Device models and the formatter editor](../screenshots/models.png)

## Integrations

Where decoded events go: MQTT brokers and webhooks, with the topic template
and delivery counters for each destination.

## Agents and Assistant

The **Agents** page describes the optional MCP server — client configs, the
tool table, and the limits to read before pointing an agent at a live network.
The **Assistant** page asks the same network the questions directly, through
the same read-only tools.

![The agents page](../screenshots/agents.png)

## Settings

Facility name, band, and operator display settings. The band here is the band
the network server runs; a gateway aimed at a different band joins nothing.
