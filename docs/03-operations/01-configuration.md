# Configuration Reference

Two audiences configure this stack, and each has one file to learn. A
Docker Compose deployment is configured entirely through `.env`; the network
server process itself reads environment variables directly, and compose passes
the `.env` values down to it. This page documents both, because the second
table is what the first one actually does.

## The `.env` File

Copy the example and fill it in before the first start:

```sh
cp .env.example .env
```

Variables without a default are required: compose refuses to start rather than
silently substituting a development password, because a stack that comes up
with known credentials is worse than one that refuses to come up.

### Required

| Variable | Notes |
| --- | --- |
| `POSTGRES_PASSWORD` | The database password, used by `ns` and `api` to build their connection URLs. Set it before the first start — see [the password trap](04-before-you-run-this.md#the-password-trap). |
| `NS_API_TOKEN` | Bearer token for the network server's application API, at least 16 characters (`openssl rand -hex 24`). Without it the API is not created at all. |

### Network Identity

| Variable | Default | Notes |
| --- | --- | --- |
| `NETWORK_NET_ID` | `000000` | LoRa network ID, 6 hex digits. Part of the DevAddr a device receives at join, so changing it later invalidates every session. `000000` is fine for a private network. |
| `NETWORK_REGION` | `US915` | One of `US915`, `EU868`, `AS923`, `AS923-2`, `AS923-3`, `AS923-4`. This is a regulatory setting, not a preference: it decides the frequencies, duty cycles and transmit limits the server applies. Set it to the band your gateways and devices are certified for. |

### Ports and Binding

| Variable | Default | Notes |
| --- | --- | --- |
| `WEB_HTTP_PORT` | `8082` | Where the console is published. |
| `WEB_HTTP_BIND_ADDRESS` | `127.0.0.1` | Loopback by default; change to `0.0.0.0` only behind a reverse proxy that terminates TLS. |
| `NS_GATEWAY_BIND_ADDRESS` | `0.0.0.0` | The one listener that must be reachable from the network. |
| `NS_GATEWAY_PORT` | `6858` | UDP port gateways point their packet forwarder at; the forwarder's default, so this usually needs no change. |
| `NS_LBS_PORT` | `30001` | LoRa Basics Station. A station dials `ws://HOST:30001/connectedtcp/<GATEWAY_EUI>`, so this port has to be reachable from the gateway the same way the UDP one is. |
| `NS_LBS_BIND_ADDRESS` | `0.0.0.0` | |
| `NS_LBS_TOKEN` | *(empty)* | A shared secret the station presents in its URL, at least 16 characters. Without it the transport still works, but anything that can reach the port can claim to be any gateway EUI and receive that device's downlinks — acceptable on a bench, not on a LAN with other tenants. Give the station the same value. |
| `NS_STATUS_PORT` | `8090` | Status endpoint, published on loopback only. |
| `NS_API_PORT` | `8091` | Application API, published on loopback only; the `api` service reaches it by service name over the internal network. |
| `NS_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. |

Two more station settings are optional: `NS_LBS_RADIO_PLAN` pushes a radio
plan to stations instead of trusting each station's own (a path inside the ns
container), and `NS_LBS_JOIN_EUIS` restricts which join servers stations
forward, as a comma-separated list of 16-hex-digit EUIs. Set `NS_LBS_ADDR=off`
inside `compose.yaml` to close the station transport entirely on a network
that will never have a station.

The MCP listener and the local model have their own variables
(`MCP_AUTH_TOKEN`, `MCP_PROFILE`, `MCP_URL`, `LLM_*`), documented on the
[agent integration](02-agent-integration-mcp.md) and
[assistant](03-ai-assistant.md) pages.

## Network Server Process Variables

Running `cmd/ns` outside compose — on a bench, or as a bare container — means
setting these directly:

| Variable | Default | Meaning |
| --- | --- | --- |
| `NS_LISTEN_ADDR` | `:6858` | UDP port gateways are pointed at |
| `NS_STATUS_ADDR` | `:8090` | `/healthz` and `/status`; `off` disables it |
| `NS_API_ADDR` | `:8091` | application API; only served when `NS_API_TOKEN` is set |
| `NS_API_TOKEN` | *(empty)* | bearer token for the API; empty disables it entirely |
| `NS_REGION` | `US915` | `US915`, `EU868`, `AS923`, `AS923-2`, `AS923-3`, `AS923-4` |
| `NS_NET_ID` | `000000` | 6 hex digits; sets the DevAddr prefix of joining devices |
| `NS_AGGREGATION_DELAY` | `200ms` | how long the first copy of a frame waits for other gateways to report the same transmission; `0` answers immediately and loses the other copies |
| `NS_DUTY_CYCLE_WINDOW` | `1h` | period duty-cycle occupancy is measured over |
| `NS_DISABLE_DUTY_CYCLE` | *(off)* | transmit without checking the band's duty cycle or dwell time. Only where the concentrator enforces them locally; the server logs a warning at startup |
| `NS_DATABASE_URL` | *(empty)* | Postgres DSN; empty means in-memory state |
| `NS_SEED_DEVICES` | *(empty)* | `devEUI:joinEUI:appKey` triples to provision at startup |
| `NS_WEBHOOK_URLS` | *(empty)* | comma separated HTTP endpoints that receive events |
| `NS_WEBHOOK_TOKEN` | *(empty)* | bearer token sent to every webhook endpoint |
| `NS_DOWNLINK_POWER_DBM` | `14` | TX power handed to the gateway |
| `NS_DEVICE_STATUS_EVERY` | `0` | ask every Nth uplink for battery/margin; 0 disables |
| `NS_GATEWAY_TIMEOUT` | `180` | seconds of silence before a gateway counts as offline |
| `NS_GATEWAY_FLUSH_INTERVAL` | `30s` | how often gateway presence and radio health are written to the store |
| `NS_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

Two of these deserve more than a table row:

- **Without `NS_DATABASE_URL`** the server warns and keeps sessions in
  memory: fine on a bench, wrong in production, because a restart loses them
  and with them the join-nonce replay protection.
- **`NS_SEED_DEVICES` is a bring-up convenience** until the console owns
  provisioning, and it is non-destructive: a device that already exists is
  left untouched, because re-seeding a joined device would reset its address,
  counters and nonce history and lock the real device out of its own session.

Webhook delivery behaviour — retries, backoff, what a `4xx` means — is
covered in [event payloads](../02-api/02-event-payloads.md).
