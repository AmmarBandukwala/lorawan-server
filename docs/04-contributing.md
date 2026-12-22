# Contributing

How to build and test this repository, how it is laid out, and where the
project stands.

## Tests

```sh
cd ns && make test      # network server: codec, region, engine, transport, API
cd api && go test ./... # console API
npm install && npm run lint && npm run build
npm run smoke           # renders the console's components and asserts on their output
```

`ns/Makefile` and `mcp/Makefile` run the Go toolchain in Docker, so no local
Go installation is needed. `make test-pg` runs the storage tests against a
real PostgreSQL; `NS_TEST_DSN` points them at a database.

The three Go modules do not share a toolchain: `ns/` is on 1.24, while `api/`
and `mcp/` are on 1.25 because the MCP Go SDK requires it. With the default
`GOTOOLCHAIN=auto` Go fetches what a module asks for, so this is invisible;
set `GOTOOLCHAIN=local` to pin the installed toolchain and `cd api && go test ./...`
becomes a startup error naming the version instead. The Dockerfiles pin the
same versions the modules declare, which is the arrangement the CI images
rely on.

A successful build and test run does not cover everything, because prose is
not compiled. After any move or rename:

```sh
./check-stale-refs.sh   # comments, docs and SQL that point at paths which no
                        # longer exist; exits non-zero when one is stale
```

It is deliberately narrow. HTTP routes, Go import paths and citations into
ChirpStack's Rust tree are excluded by construction, on the principle that a
check producing false positives is a check that gets ignored.

## Layout

```
ns/            network server — protocol codec, regions, engine, gateway
               transport, integrations, provisioning API (see ns/README.md)
api/           console API: reads ns_* tables, provisions through the ns API,
               and hosts the assistant (llm/, mcpclient/, assistant/)
mcp/           optional MCP server for agents — its own module and go.mod
src/           React console
db/            database bootstrap (schema is owned by the services' migrations)
docs/          the documentation tree — the single source, rendered by GitHub
               and by the console's Docs blade
```

## Licensing

MIT — see [LICENSE](../LICENSE).

```
Copyright (c) 2026 Ammar Bandukwala
```

Use it, modify it, distribute it, incorporate it into commercial products. The
one condition is the standard one: the copyright notice and the permission
notice remain attached to any copy or substantial portion of the source.
Attribution in your own documentation is welcome, but MIT requires nothing
beyond that notice.

## Credits

Protocol behaviour follows the LoRaWAN 1.0.3 and RP002 1.0.3 specifications,
RFC 4493 and the LoRaWAN ADR application note; those are read as documents,
not vendored, and the normative source for regional parameters is RP002.

A small number of test vectors and one algorithm's parameterisation were
derived from an MIT-licensed LoRaWAN implementation. That license is
compatible with this one, and because MIT requires the notice to accompany
those portions,
[`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) names exactly what was
taken, where it landed, and reproduces the upstream notice.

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

[`ns/README.md`](../ns/README.md) holds the full list with the reasoning
behind each item, together with the milestone roadmap.
