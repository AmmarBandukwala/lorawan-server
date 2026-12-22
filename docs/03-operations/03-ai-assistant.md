# Ask the network with a local model

The console has a built-in assistant: ask "why has node 0011223344556677 not
reported since Tuesday" and it looks the answer up rather than guessing at it.
It is a second MCP client, so it reads through the same
[listener an external agent uses](02-agent-integration-mcp.md) and sees exactly
what that agent would see.

It needs a model endpoint and a listener, and stays off without both. The
simplest way to supply one is the model that ships with this stack, which
pulls `qwen2.5:7b-instruct-q4_K_M` into a named volume and serves it on the
internal network:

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
`LLM_BASE_URL=http://host.docker.internal:11434/v1`, LM Studio, or a hosted
one with `LLM_API_KEY`. Set `LLM_BASE_URL` and `LLM_MODEL` without `MCP_URL`
and the assistant declines to run: a model answering about a network it cannot
see is indistinguishable from a correct answer, which makes it worse than no
answer.

**It can only read.** The tool filter lives in the console, not the listener,
so the assistant cannot queue a frame or change a device even when the
listener is started with `MCP_PROFILE=operate`. An answer that describes an
action it took is a bug.

The page names the model and shows the endpoint every question goes to,
because the argument for a local model is that nothing leaves your network,
and that is only reassuring if you can check it.

## What to expect from a local model

The assumption this stack is sized for is **CPU, on ARM64 or x86**. The Ollama
image carries both architectures and nothing in the compose file is
architecture-specific. A GPU is an optimisation on top of that, never a
requirement.

On CPU the binding constraint is memory, not speed. Measured on an Apple
Silicon Mac with Docker Desktop, which gives containers no GPU at all —
`--gpus=all` fails with "no known GPU vendor found" — so these are honest CPU
numbers rather than a Mac penalty:

| | |
| --- | --- |
| Model on disk | 4.7 GB |
| Resident with the model loaded at 16k | about 5.4–5.8 GB of the Docker VM |
| Cold question, model not yet loaded | about 64 s to an answer |
| Same question again | about 6 s |
| Prompt processing | roughly 55–140 tokens a second |
| Answer generation | roughly 4–11 tokens a second |

The second row is the one that bites. Docker Desktop's VM gets whatever memory
the desktop app is configured to hand it, 8 GiB by default, and the model
takes most of it; the rest of the stack together uses about 50 MiB. Raising
that in Docker Desktop's settings helps more than anything in this repository
does. If the host cannot spare about 6 GiB, use the smaller model instead —
`LLM_MODEL=qwen2.5:3b-instruct-q4_K_M`, about 2 GB — and expect it to be worse
at tool calling, not merely slower.

The fourth row is why the first question feels broken and the second does not:
the runtime loads the weights and processes the fixed prompt once, then reuses
the cached prefix, so a multi-round lookup pays that cost once rather than per
round.

That minute of silence is itself a hazard, because a proxy between the browser
and the api counts idle seconds and closes a connection that has said nothing
for 60. The assistant's stream therefore sends a keepalive comment every 15
seconds while the model is thinking. It is an SSE comment, which every
conforming client ignores, so the page needs no special handling and neither
does yours — the stream survives an nginx, a Caddy, a cloud load balancer or a
corporate proxy without anyone editing its idle timeout. If you put the
console behind something with a shorter timeout than 15 seconds, that is the
number to change.

## Add a GPU

On a Linux host with a vendor container toolkit, layer the override:

```sh
docker compose -f compose.yaml -f compose.gpu.yaml --profile llm up -d
```

It overrides the service rather than adding a second one, so the service keeps
the name `ollama` and `LLM_BASE_URL` is the same string on a CPU box and on a
machine with four cards. It also relaxes the two CPU guards — one loaded
model, one request at a time — which exist because an 8 GiB VM cannot afford a
second set of KV cache; on a host with real VRAM, raise them to what you have
measured, not to whatever the machine will accept.

**This path has not been run.** It was written on a Mac, where no container
toolkit exists, so what is verified here is that the configuration renders and
merges correctly, not that inference lands on a card. The CPU path above is
the one that was run end to end.

## The context window has to be 16k

Measured against the real Qwen2.5 tokenizer, the first request of a question
costs **4,199 tokens** before the model reads a single result: 1,870 for the
twelve tool definitions, 1,684 for the event vocabulary, 645 for the guidance
and framing.

A window smaller than that does not fail loudly. The runtime truncates the
request, often dropping the system turn, and the model stops calling tools
while still answering fluently — which reads like a weak model, so check the
window first.

The `llm` profile sets `OLLAMA_CONTEXT_LENGTH=16384` for you. For any other
runtime it has to be configured there, because the console sends `max_tokens`
and `temperature` and nothing else: `OLLAMA_CONTEXT_LENGTH=16384` on an Ollama
server, `PARAMETER num_ctx 16384` in a Modelfile, or `--max-model-len 16384`
for vLLM.

## What to expect from the answers

The honest limitation on quality is model size. Below roughly a 7-8B model
quantised, tool calling gets unreliable: the model answers from general
LoRaWAN knowledge instead of looking, and produces advice that reads well and
describes a network it never read. The page lists which lookups it actually
made, so a confident answer backed by no lookups is visible rather than
hidden.

`qwen2.5:7b-instruct-q4_K_M` was verified against this stack end to end, and
the result is worth reading carefully because it is both good and wrong. Asked
how many devices are provisioned, it called `list_devices`, read the real
answer, and named five of the six devices that exist — correct names, wrong
count, having been shown all six in a result small enough that nothing was
truncated. So the failure this design guards against (answered without
looking) is caught, and the failure it cannot guard against (looked, then
miscounted) is not. Treat a number it gives you as a starting point, not as a
figure. The page shows which lookups backed the answer, which is what makes
the difference checkable.
