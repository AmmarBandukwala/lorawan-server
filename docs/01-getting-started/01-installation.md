# Install and start the stack

Install Fieldnode with Docker Compose, start the stack, and verify the whole
path — socket, protocol, session, storage, console — without any radio
hardware.

## Prerequisites

- Docker with Compose v2.
- At least 1 GB of free memory.
- TCP 8082, TCP 30001 and UDP 6858 free on the host.

## Start the stack

1. Copy the example environment file:

   ```sh
   cp .env.example .env
   ```

2. Open `.env` and set two values:

   | Variable | What it is |
   | --- | --- |
   | `POSTGRES_PASSWORD` | The database password. Set it before the first start — see [the password trap](../03-operations/04-before-you-run-this.md#the-password-trap). |
   | `NS_API_TOKEN` | The bearer token for the provisioning and downlink API. |

   `openssl rand -hex 24` produces a suitable value for both.

3. Decide the network ID. `NETWORK_NET_ID` defaults to `000000`, which is fine
   for a private network: the LoRa Alliance allocates NetIDs for operators
   sharing public spectrum. It is neither a secret nor random — an OTAA device
   must be programmed with the same value or it will reject this network's
   join-accept — so if you set your own, record it, and note that changing it
   later invalidates every session.

4. Build and start:

   ```sh
   docker compose up --build -d
   ```

5. Open **http://127.0.0.1:8082**.

Compose refuses to start when a required variable is unset rather than
substituting a development default, so a stack that started has real
credentials in it. The first start builds the images before anything comes
up; later starts skip that and are fast.

The console has no login of its own, which is why it binds to loopback. For
LAN or WAN access, put it behind an authenticated TLS reverse proxy; do not
publish the port directly. The gateway UDP port is the one listener that must
be reachable from the network — restrict it to the gateway subnet at the
firewall.

## What runs

| Service | What it does | Reachable at |
| --- | --- | --- |
| `ns` | The network server. Protocol, sessions, MAC, ADR, duty cycle, provisioning API. | UDP 6858 and TCP 30001 for gateways; 8090 and 8091 on loopback |
| `api` | The console's read API and provisioning proxy. | internal only |
| `web` | The React console, behind nginx, which proxies `/api` to `api`. | http://127.0.0.1:8082 |
| `db` | PostgreSQL. Each service owns its own tables through its own migration runner. | internal only |
| `mcp` | Optional MCP server for agents. Off unless you start the profile. | 8092 on loopback |
| `ollama` | Optional local model for the assistant. Off unless you start the profile. | 11434 on loopback |
| `llm-model` | One-shot: fetches the model into the volume, then exits. Part of the same profile. | — |

The database and the API are on an internal Docker network with no published
ports, so nothing outside the host can reach them.

## Verify without radio hardware

No gateway or sensor is required to exercise the software. `nsbench` is a
simulated gateway and a simulated class-A device that talk to a running server
over a real UDP socket: it joins over the air, sends a confirmed uplink,
receives the acknowledgement, and reports the result.

```sh
cd ns && make smoke
```

That runs the real network server binary and the real `nsbench` against each
other, and also checks the health endpoint and clean shutdown. To drive a
stack that is already running, provision the device `nsbench` uses by default
and run it; both commands work as written:

```sh
curl -X POST http://127.0.0.1:8091/api/v1/devices \
  -H "Authorization: Bearer $NS_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"dev_eui":"0011223344556677","join_eui":"0102030405060708","app_key":"2B7E151628AED2A6ABF7158809CF4F3C","name":"Simulated device"}'

cd ns && go run ./cmd/nsbench -net-id 123456
```

The simulator announces a gateway with EUI `AA55555555555555`, so it appears in
the console alongside any real gateways. `-gateway-eui`, `-dev-eui`,
`-join-eui` and `-app-key` override the defaults.

Within seconds the console shows the gateway online, the device joined, and
the frame in the event log.

This is also the check to run after a real installation. A device registered
through the console should appear as `Offline` / `Not joined` until it
transmits; the simulator exercises the whole path without a radio. If devices
appear but no traffic does, the gateway is not reaching UDP 6858.
`http://127.0.0.1:8090/status` lists every forwarder the server has heard
from, which establishes whether the packets are arriving at all.

You now have a running network with a joined device in it. Next: [take a tour
of the console](02-tour-the-console.md), or go straight to
[connecting a real gateway](03-connect-a-gateway.md).
