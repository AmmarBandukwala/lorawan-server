# Before you run this in production

Running this yourself carries obligations that a feature list does not show.
Each one is a design fact of the stack, not a preference — read them before
the first device is on a roof.

## Devices set the pace, not the operator

This is a class-A network: a device can be reached only in the two short
windows after it transmits, and is silent until its next scheduled report.
There is no immediate downlink. A queued frame waits in the device's single
pending slot until it next wakes, which for an hourly sensor can be hours, and
an absence of recent traffic is usually normal rather than a fault. Class B
and class C are not implemented.

## The band has to match on both sides

`NS_REGION` in `.env` and the forwarder's `global_conf.json` must name the
same band. A gateway aimed at a server running a different band joins nothing,
and the symptom is silence rather than an error. UDP packet forwarders have no
configuration channel: the server cannot correct a gateway that was configured
incorrectly. Basics Station is the only transport here where configuration can
be pushed.

## Duty cycle is a legal limit, not a preference

The server enforces the band's sub-band airtime budget and refuses
transmissions that would exceed it, counting each denial. The refusal is
correct behaviour, and it will occasionally delay a downlink. The ledger
survives a restart, so a restarted server cannot spend allowance it has
already used.

## The console has no login of its own

It binds to loopback for that reason. On a LAN or WAN, put it behind an
authenticated TLS reverse proxy rather than publishing the port. UDP 6858 is
the one listener that must be reachable from the network; restrict it to the
gateway subnet at the firewall.

## The database holds what cannot be rebuilt

Device keys, join nonces and frame counter state live in the `postgres-data`
volume. Losing it does not mean re-entering a few settings: every OTAA device
on the network has to be de-provisioned and joined again. Back that volume up.
`docker compose down` stops the stack and keeps the volume; `-v` deletes it.

## The password trap

**Changing `POSTGRES_PASSWORD` later does not change the database's password.**
PostgreSQL applies it only when the volume is first initialised, so editing it
in `.env` afterwards leaves every service unable to connect. Either change it
in both places:

```sh
docker compose exec db psql -U fieldnode -d fieldnode -c \
  "ALTER ROLE fieldnode WITH PASSWORD 'new password'"
```

or accept the data loss and start over with `docker compose down -v`.
