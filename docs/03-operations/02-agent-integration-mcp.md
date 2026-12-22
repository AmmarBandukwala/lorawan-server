# Agent Integration (MCP)

An optional service speaks the Model Context Protocol, so an agent can answer
questions about the network from live state rather than from inference. It is
disabled unless started, because it adds an authenticated listener that can act
on the network.

The tool inventory, resources, prompts, and the reasoning behind the
exclusions live in [`mcp/README.md`](../../mcp/README.md); this page is how you
run the thing and point a client at it.

## Start It with Docker Compose

Set `MCP_AUTH_TOKEN` in `.env` first (`openssl rand -hex 24`). It must be a
different secret from `NS_API_TOKEN`: a single value guarding both this
listener and the network server's API means one leak compromises both, and the
process refuses to start when the two are equal. Then:

```sh
docker compose --profile mcp up -d
```

The service is behind a profile, so pulling the stack up does not open a door.
It is published on loopback by default (`MCP_BIND_ADDRESS`, `MCP_HTTP_PORT`),
reads both upstreams over the internal network, and health-checks itself with
`fieldnode-mcp -healthz` — the runtime image is distroless, so the binary has
to be its own probe.

## Choose a Transport

Two transports. **stdio** is the default and the usual one: the host spawns
the process, so whoever can start it is whoever can use the token, and there
is no second access control to get wrong. **Streamable HTTP** is for a host
that cannot spawn a process.

```
NS_API_URL=http://127.0.0.1:8091 \
NS_STATUS_URL=http://127.0.0.1:8090 \
NS_API_TOKEN=<the network server's NS_API_TOKEN> \
./fieldnode-mcp
```

Two base URLs, because the network server keeps its unauthenticated health
endpoint on a different port from its authenticated API, and that split is
deliberate. `NS_STATUS_URL` is optional; leaving it unset reads `/status` from
the API base, which usually 404s, and the server warns at startup rather than
failing quietly.

The token is the network server's own `NS_API_TOKEN`. It is read once from the
environment, is never a tool argument, and is never logged — which is why it is
configuration and not an input. A token a model can name in a tool call is a
token it can exfiltrate in plain text.

### Claude Desktop / Any Stdio Client

```json
{
  "mcpServers": {
    "fieldnode": {
      "command": "/path/to/fieldnode-mcp",
      "env": {
        "NS_API_URL": "http://127.0.0.1:8091",
        "NS_STATUS_URL": "http://127.0.0.1:8090",
        "NS_API_TOKEN": "..."
      }
    }
  }
}
```

Put the token in the client's config, not in a prompt. Anything that appears
in a prompt appears in a transcript.

### Over HTTP

Set `MCP_HTTP_ADDR` and the same process listens instead, at `/mcp`:

```
NS_API_URL=http://ns:8091 NS_STATUS_URL=http://ns:8090 NS_API_TOKEN=... \
MCP_HTTP_ADDR=127.0.0.1:8092 \
MCP_AUTH_TOKEN=<a second, different token> \
./fieldnode-mcp
```

`MCP_AUTH_TOKEN` is required with a listener, and the process **refuses to
start if it equals `NS_API_TOKEN`**. Every request needs
`Authorization: Bearer <token>`. `/healthz` is the exception: it is
unauthenticated, returns `{"status":"ok"}`, and says nothing about the network
— an orchestrator should not need a secret to learn that a process is up, and
should not be able to read a fleet through it. A wrong path answers 404 naming
`/mcp`, because the common mistake is a client pointed at root.

The listener is **stateless**. Nothing here calls back into a client —
sampling, roots and server-initiated logging are all deprecated at protocol
revision 2026-07-28 — so there is no session to leak and nothing to resume.

**Plain HTTP.** A bearer token over an unencrypted link is readable by anyone
who can see the wire, so bind to loopback or put TLS in front. There is **no
rate limit**: a useful one needs to know which caller is which, and a single
shared token cannot tell. Anything beyond loopback should sit behind a proxy
that can.

A Go host authenticates by giving the transport an `*http.Client`, not a
token:

```go
transport := &mcp.StreamableClientTransport{
    Endpoint: "http://127.0.0.1:8092/mcp",
    HTTPClient: &http.Client{Transport: myBearerRoundTripper},
}
```

## Choose a Profile

By default an agent can only read, which is the appropriate setting for almost
every deployment. `MCP_PROFILE=operate` adds queueing a downlink, cancelling
one, requesting a battery report and changing a device's configuration.
Creating a device, changing an event destination and installing a payload
formatter are absent from every profile;
[`mcp/README.md`](../../mcp/README.md) explains why those are excluded rather
than merely gated.

## The Console's Agents Page

The console has a page for this service, under **Agents** in the sidebar. It
shows four things: whether a listener answers `/healthz`, two ready-to-paste
client configs, the full tool table with a read/write badge on each, and the
limits an operator should read before pointing an agent at a live network.

![The Agents page: client configs and the tool inventory](../screenshots/agents.png)

It never displays a token: the generated configs carry
`PASTE_MCP_AUTH_TOKEN_FROM_ENV` and `PASTE_NS_API_TOKEN_FROM_ENV` rather than
real values. A console that fetched a secret to save the operator a step would
dissolve the separation between this listener and the network server's API.
And the page cannot read the MCP process's configuration — `MCP_PROFILE` lives
in that container's environment — so the tool table describes what this build
offers and never presents itself as live state.

For the page to report anything other than "not enabled on this deployment",
tell it where to look, in `.env`, as a **separate variable from the MCP
service's own config** — the console reaches the listener over the internal
network while an agent reaches it through whatever address the operator's
machine can resolve:

```
MCP_URL=http://mcp:8092
```

Set it alongside `MCP_AUTH_TOKEN` and restart the `api` service. Leaving it
unset is the honest default: the page then reports that this deployment has no
listener, rather than reporting a service as broken because nothing answers a
name that was never started. The page distinguishes four states — not
configured, reachable, configured-but-not-answering, and cannot be established
— because each has a different remedy.

The console's built-in [assistant](03-ai-assistant.md) is a second client of
this same listener.
