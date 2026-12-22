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

## Contents

- [Quick start](#quick-start)
- [Where the documentation lives](#where-the-documentation-lives)
- [Agent integration (MCP)](#agent-integration-mcp)
- [Ask the network](#ask-the-network)
- [Operational considerations](#operational-considerations)
- [Contributing](#contributing)
- [Status](#status)

## Quick start

Requirements: Docker with Compose v2, roughly a gigabyte of free memory, and TCP
8082, TCP 30001 and UDP 6858 free on the host.

```sh
cp .env.example .env
```

Open `.env` and set two values:

| Variable | What it is |
| --- | --- |
| `POSTGRES_PASSWORD` | The database password. Set it before the first start — see [the password trap](#the-password-trap). |
| `NS_API_TOKEN` | The bearer token for the provisioning and downlink API. |

`openssl rand -hex 24` produces a suitable value for the password and the token.

The network ID (`NETWORK_NET_ID`) defaults to `000000`, which is fine for a
private network: the LoRa Alliance allocates NetIDs for operators sharing public
spectrum. It is neither a secret nor random — an OTAA device must be programmed
with the same value or it will reject this network's join-accept — so if you do
set your own, record it, and note that changing it later invalidates every
session.

Then:

```sh
docker compose up --build -d
```

and open **http://127.0.0.1:8082**.

Compose refuses to start when a required variable is unset rather than
substituting a development default, so a stack that started has real credentials
in it. The first start takes a few minutes while the images build; later starts are
fast.

The console has no login of its own, which is why it binds to loopback. For LAN or
WAN access, put it behind an authenticated TLS reverse proxy; do not publish the
port directly. The gateway UDP port is the one listener that must be reachable from
the network — restrict it to the gateway subnet at the firewall.

## Where the documentation lives

The documentation lives in [`docs/`](docs/) as structured markdown — the
single source for both GitHub readers and the console's **Docs** blade, which
renders these exact files. The walkthroughs that used to be in this README are
now pages there:

- [`docs/01-getting-started/`](docs/01-getting-started/) — install and verify,
  a tour of the console, connect a gateway, register a device, decode
  payloads, read the event log.
- `docs/02-api/` — the application API reference (in progress).
- `docs/03-operations/` — configuration, agents, the assistant, production
  notes, troubleshooting (in progress).
- `docs/04-contributing.md` — contributing and status (in progress).

Until a section above lands, its content still lives where it always did: the
remaining sections of this README, and the developer documentation in
[`ns/README.md`](ns/README.md) and [`mcp/README.md`](mcp/README.md).

## Agent integration (MCP)

An optional service speaks the Model Context Protocol, so an agent can answer
questions about the network from live state rather than from inference. It is
disabled unless started, because it adds an authenticated listener that can act on
the network.

Set `MCP_AUTH_TOKEN` in `.env` first (`openssl rand -hex 24`). It must be a
different secret from `NS_API_TOKEN`: a single value guarding both this listener and
the network server's API means one leak compromises both, and the process refuses to
start when the two are equal. Then:

```sh
docker compose --profile mcp up -d
```

The console has an **Agents** page covering it: whether a listener is responding, two
ready-to-use client configurations, every tool with a read/write indicator, and the
limitations worth reading before connecting an agent to a live network.

![The Agents page: client configs and the tool inventory](docs/screenshots/agents.png)

It never displays a token: the configs carry placeholders, because a console holding
the listener's secret would undo the separation between it and the network server's
API.

By default an agent can only read, which is the appropriate setting for almost every
deployment. `MCP_PROFILE=operate` adds queueing a downlink, cancelling one, requesting
a battery report and changing a device's configuration. Creating a device, changing an
event destination and installing a payload formatter are absent from every profile;
[`mcp/README.md`](mcp/README.md) explains why those are excluded rather than merely
gated.

## Ask the network

The console has a built-in assistant: ask "why has node 0011223344556677 not
reported since Tuesday" and it looks the answer up rather than guessing at it. It is
a second MCP client, so it reads through the same listener an external agent uses and
sees exactly what that agent would see.

It needs a model endpoint and a listener, and stays off without both. The simplest
way to supply one is the model that ships with this stack, which pulls
`qwen2.5:7b-instruct-q4_K_M` into a named volume and serves it on the internal
network:

```sh
docker compose --profile mcp --profile llm up -d
```

with these three in `.env`:

```sh
LLM_BASE_URL=http://ollama:11434/v1
LLM_MODEL=qwen2.5:7b-instruct-q4_K_M
MCP_URL=http://mcp:8092
```

Any OpenAI-compatible endpoint works instead — Ollama or vLLM on the host with
`LLM_BASE_URL=http://host.docker.internal:11434/v1`, LM Studio, or a hosted one with
`LLM_API_KEY`. Set `LLM_BASE_URL` and `LLM_MODEL` without `MCP_URL` and the assistant
declines to run: a model answering about a network it cannot see is indistinguishable
from a correct answer, which makes it worse than no answer.

**It can only read.** The tool filter lives in the console, not the listener, so the
assistant cannot queue a frame or change a device even when the listener is started
with `MCP_PROFILE=operate`. An answer that describes an action it took is a bug.

The page names the model and shows the endpoint every question goes to, because the
argument for a local model is that nothing leaves your network, and that is only
reassuring if you can check it.

### What to expect from a local model

The assumption this stack is sized for is **CPU, on ARM64 or x86**. The Ollama image
carries both architectures and nothing in the compose file is architecture-specific. A
GPU is an optimisation on top of that, never a requirement.

On CPU the binding constraint is memory, not speed. Measured on an Apple Silicon Mac
with Docker Desktop, which gives containers no GPU at all — `--gpus=all` fails with
"no known GPU vendor found" — so these are honest CPU numbers rather than a Mac penalty:

| | |
| --- | --- |
| Model on disk | 4.7 GB |
| Resident with the model loaded at 16k | about 5.4–5.8 GB of the Docker VM |
| Cold question, model not yet loaded | about 64 s to an answer |
| Same question again | about 6 s |
| Prompt processing | roughly 55–140 tokens a second |
| Answer generation | roughly 4–11 tokens a second |

The second row is the one that bites. Docker Desktop's VM gets whatever memory the
desktop app is configured to hand it, 8 GiB by default, and the model takes most of it;
the rest of the stack together uses about 50 MiB. Raising that in Docker Desktop's
settings helps more than anything in this repository does. If the host cannot spare
about 6 GiB, use the smaller model instead — `LLM_MODEL=qwen2.5:3b-instruct-q4_K_M`,
about 2 GB — and expect it to be worse at tool calling, not merely slower.

The fourth row is why the first question feels broken and the second does not: the
runtime loads the weights and processes the fixed prompt once, then reuses the cached
prefix, so a multi-round lookup pays that cost once rather than per round.

That minute of silence is itself a hazard, because a proxy between the browser and the
api counts idle seconds and closes a connection that has said nothing for 60. The
assistant's stream therefore sends a keepalive comment every 15 seconds while the model
is thinking. It is an SSE comment, which every conforming client ignores, so the page
needs no special handling and neither does yours — the stream survives an nginx, a Caddy,
a cloud load balancer or a corporate proxy without anyone editing its idle timeout. If
you put the console behind something with a shorter timeout than 15 seconds, that is the
number to change.

### Adding a GPU

On a Linux host with a vendor container toolkit, layer the override:

```sh
docker compose -f compose.yaml -f compose.gpu.yaml --profile llm up -d
```

It overrides the service rather than adding a second one, so the service keeps the name
`ollama` and `LLM_BASE_URL` is the same string on a CPU box and on a machine with four
cards. It also relaxes the two CPU guards — one loaded model, one request at a time —
which exist because an 8 GiB VM cannot afford a second set of KV cache; on a host with
real VRAM, raise them to what you have measured, not to whatever the machine will
accept.

**This path has not been run.** It was written on a Mac, where no container toolkit
exists, so what is verified here is that the configuration renders and merges correctly,
not that inference lands on a card. The CPU path above is the one that was run end to
end.

The honest limitation on quality is model size. Below roughly a 7-8B model quantised,
tool calling gets unreliable: the model answers from general LoRaWAN knowledge instead
of looking, and produces advice that reads well and describes a network it never read.
The page lists which lookups it actually made, so a confident answer backed by no
lookups is visible rather than hidden.

`qwen2.5:7b-instruct-q4_K_M` was verified against this stack end to end, and the result
is worth reading carefully because it is both good and wrong. Asked how many devices are
provisioned, it called `list_devices`, read the real answer, and named five of the six
devices that exist — correct names, wrong count, having been shown all six in a result
small enough that nothing was truncated. So the failure this design guards against
(answered without looking) is caught, and the failure it cannot guard against (looked,
then miscounted) is not. Treat a number it gives you as a starting point, not as a
figure. The page shows which lookups backed the answer, which is what makes the
difference checkable.

### The context window has to be 16k

Measured against the real Qwen2.5 tokenizer, the first request of a question costs
**4,199 tokens** before the model reads a single result: 1,870 for the twelve tool
definitions, 1,684 for the event vocabulary, 645 for the guidance and framing.

A window smaller than that does not fail loudly. The runtime truncates the request,
often dropping the system turn, and the model stops calling tools while still answering
fluently — which reads like a weak model, so check the window first.

The `llm` profile sets `OLLAMA_CONTEXT_LENGTH=16384` for you. For any other runtime it
has to be configured there, because the console sends `max_tokens` and `temperature`
and nothing else: `OLLAMA_CONTEXT_LENGTH=16384` on an Ollama server, `PARAMETER
num_ctx 16384` in a Modelfile, or `--max-model-len 16384` for vLLM.

## Operational considerations

Running this yourself carries obligations that a feature list does not show.

**Devices set the pace, not the operator.** This is a class-A network: a device can be
reached only in the two short windows after it transmits, and is silent until its next
scheduled report. There is no immediate downlink. A queued frame waits in the device's
single pending slot until it next wakes, which for an hourly sensor can be hours, and
an absence of recent traffic is usually normal rather than a fault. Class B and class
C are not implemented.

**The band has to match on both sides.** `NS_REGION` in `.env` and the forwarder's
`global_conf.json` must name the same band. A gateway aimed at a server running a
different band joins nothing, and the symptom is silence rather than an error. UDP
packet forwarders have no configuration channel: the server cannot correct a gateway
that was configured incorrectly. Basics Station is the only transport here where
configuration can be pushed.

**Duty cycle is a legal limit, not a preference.** The server enforces the band's
sub-band airtime budget and refuses transmissions that would exceed it, counting each
denial. The refusal is correct behaviour, and it will occasionally delay a downlink.
The ledger survives a restart, so a restarted server cannot spend allowance it has
already used.

**The console has no login of its own.** It binds to loopback for that reason. On a
LAN or WAN, put it behind an authenticated TLS reverse proxy rather than publishing
the port. UDP 6858 is the one listener that must be reachable from the network;
restrict it to the gateway subnet at the firewall.

**The database holds what cannot be rebuilt.** Device keys, join nonces and frame
counter state live in the `postgres-data` volume. Losing it does not mean re-entering
a few settings: every OTAA device on the network has to be de-provisioned and joined
again. Back that volume up. `docker compose down` stops the stack and keeps the
volume; `-v` deletes it.

### The password trap

**Changing `POSTGRES_PASSWORD` later does not change the database's password.**
PostgreSQL applies it only when the volume is first initialised, so editing it in
`.env` afterwards leaves every service unable to connect. Either change it in both
places:

```sh
docker compose exec db psql -U fieldnode -d fieldnode -c \
  "ALTER ROLE fieldnode WITH PASSWORD 'new password'"
```

or accept the data loss and start over with `docker compose down -v`.

## Contributing

### Tests

```sh
cd ns && make test      # network server: codec, region, engine, transport, API
cd api && go test ./... # console API
npm install && npm run lint && npm run build
npm run smoke           # renders the console's components and asserts on their output
```

`ns/Makefile` and `mcp/Makefile` run the Go toolchain in Docker, so no local Go
installation is needed. `make test-pg` runs the storage tests against a real
PostgreSQL; `NS_TEST_DSN` points them at a database.

The three Go modules do not share a toolchain: `ns/` is on 1.24, while `api/` and
`mcp/` are on 1.25 because the MCP Go SDK requires it. With the default
`GOTOOLCHAIN=auto` Go fetches what a module asks for, so this is invisible; set
`GOTOOLCHAIN=local` to pin the installed toolchain and `cd api && go test ./...`
becomes a startup error naming the version instead. The Dockerfiles pin the same
versions the modules declare, which is the arrangement the CI images rely on.

A successful build and test run does not cover everything, because prose is not
compiled. After any move or rename:

```sh
./check-stale-refs.sh   # comments, docs and SQL that point at paths which no
                        # longer exist; exits non-zero when one is stale
```

It is deliberately narrow. HTTP routes, Go import paths and citations into ChirpStack's
Rust tree are excluded by construction, on the principle that a check producing false
positives is a check that gets ignored.

### Layout

```
ns/            network server — protocol codec, regions, engine, gateway
               transport, integrations, provisioning API (see ns/README.md)
api/           console API: reads ns_* tables, provisions through the ns API,
               and hosts the assistant (llm/, mcpclient/, assistant/)
mcp/           optional MCP server for agents — its own module and go.mod
src/           React console
db/            database bootstrap (schema is owned by the services' migrations)
docs/          screenshots used by this README
```

### Licensing

MIT — see [LICENSE](LICENSE).

```
Copyright (c) 2026 Ammar Bandukwala
```

Use it, modify it, distribute it, incorporate it into commercial products. The one
condition is the standard one: the copyright notice and the permission notice remain
attached to any copy or substantial portion of the source. Attribution in your own
documentation is welcome, but MIT requires nothing beyond that notice.

### Credits

Protocol behaviour follows the LoRaWAN 1.0.3 and RP002 1.0.3 specifications, RFC
4493 and the LoRaWAN ADR application note; those are read as documents, not
vendored, and the normative source for regional parameters is RP002.

A small number of test vectors and one algorithm's parameterisation were derived
from an MIT-licensed LoRaWAN implementation. That license is compatible with this
one, and because MIT requires the notice to accompany those portions,
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) names exactly what was taken,
where it landed, and reproduces the upstream notice.

## Status

**Implemented and covered by tests**

- OTAA and ABP activation, session and frame-counter management
- Adaptive data rate, confirmed uplinks and their acknowledgements
- Multi-gateway reception with de-duplication
- Duty-cycle and time-on-air enforcement, with a ledger that survives a restart
- Semtech UDP and LoRa Basics Station gateway transports
- MQTT and webhook integrations; JavaScript payload formatters
- Regions: US915, EU868, AS923 including the -2, -3 and -4 offsets

**Not implemented**

| Item | Consequence |
| --- | --- |
| Class B and class C | Devices are reachable only in the two RX windows following their own transmission. There is no immediate downlink. |
| LoRaWAN 1.1, roaming, FUOTA | This server implements LoRaWAN 1.0.3. |
| Multi-gateway downlink transmission | A downlink is sent through the single gateway with the best signal-to-noise, not through every gateway that heard the device. |
| RX-window detection | Packet forwarders do not report which window a frame arrived in, so every uplink is treated as RX1. |
| Cross-process airtime reservation | Duty-cycle bookings are written on a timer, so two `ns` instances can each reserve the same slot. Run a single instance. |
| Station reconfiguration | `router_config` is sent at handshake only; a station must reconnect to learn a changed band or RX2 setting. The concentrator plan (`sx1301_conf`) is not pushed unless `NS_LBS_RADIO_PLAN` names a file. |
| `NewChannelReq` on US915 | Refused. The RX1-to-downlink-channel mapping is derived from the channel index, so an arbitrary user channel needs downlink-side work that is not present. |
| `ADRParamSetupReq` (CID 0x0C) | `ADRACKLimit` and `ADRACKDelay` come from server configuration, not from the device profile. |

[`ns/README.md`](ns/README.md) holds the full list with the reasoning behind each
item, together with the milestone roadmap.
