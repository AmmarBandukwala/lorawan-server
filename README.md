# Fieldnode

**A LoRaWAN network server and operations console you can run yourself.**

Point a gateway at it, register a device, and read what the sensor said. There is
no gateway bridge, no MQTT broker and no Redis: the network server speaks the
Semtech UDP protocol and LoRa Basics Station directly, and everything it knows
lives in a single PostgreSQL database beside it.

![The network overview](docs/screenshots/overview.png)

It is intended for a private deployment of tens to a few thousand devices, where
the operator needs to explain why a device stopped reporting without routing the
telemetry through a third-party cloud to find out.

## Quick start

Requirements: Docker with Compose v2, roughly a gigabyte of free memory, and
TCP 8082, TCP 30001 and UDP 6858 free on the host.

```sh
cp .env.example .env
```

Open `.env` and set two values: `POSTGRES_PASSWORD` (before the first start —
see [the password trap](docs/03-operations/04-before-you-run-this.md#the-password-trap))
and `NS_API_TOKEN`, the bearer token for the provisioning and downlink API.
`openssl rand -hex 24` produces a suitable value for both. Then:

```sh
docker compose up --build -d
```

and open **http://127.0.0.1:8082**. The first start takes a few minutes while
the images build; later starts are fast.

Verify the whole path — socket, protocol, session, storage, console — without
any radio hardware:

```sh
cd ns && make smoke
```

Then follow the [getting-started guide](docs/01-getting-started/01-installation.md)
to connect a gateway, register a device, and turn bytes into readings.

## Where the documentation lives

The documentation lives in [`docs/`](docs/) as structured markdown — the
single source for both GitHub readers and the console's **Docs** blade, which
renders these exact files:

- [`docs/01-getting-started/`](docs/01-getting-started/) — install and verify,
  a tour of the console, connect a gateway, register a device, decode
  payloads, read the event log.
- [`docs/02-api/`](docs/02-api/) — the application API: overview, event
  payloads, and an OpenAPI specification rendered as an interactive
  Swagger UI reference.
- [`docs/03-operations/`](docs/03-operations/) — configuration reference,
  agent integration (MCP), the assistant, production notes, troubleshooting.
- [`docs/04-contributing.md`](docs/04-contributing.md) — tests, layout,
  licensing, credits, and project status.
