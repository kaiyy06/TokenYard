# Privacy and security

TokenYard runs on your machine and handles your prompts and your API keys, so here is exactly
what it does with them.

## What stays on your machine

- **Prompts and responses are never stored.** The usage database (`~/.tokenyard/usage.db`)
  holds, per request: the time, the endpoint, the model, token counts, cost, latency, status,
  and the routing decision. No text from the conversation.
- **API keys are never stored.** Your agent sends its key with each request, and TokenYard
  forwards it to the provider unchanged. It does not read, log or keep it.
- **Sessions are kept by hash.** To recognize a conversation, TokenYard hashes the system
  prompt and first user message and keeps only the hash, in memory. It is forgotten after two
  idle hours or when the gateway stops.
- **It listens on `127.0.0.1` only**, so other machines on your network cannot reach it. Bind
  another address only inside a container, and publish the port on the host's loopback (see
  [docker.md](docker.md)).
- **No telemetry.** TokenYard sends nothing about you or your usage anywhere.

## What leaves your machine

1. **Your requests, to your provider**, exactly as they would without TokenYard (with the model
   and effort changed when routing is on).
2. **The OpenRouter price list**, fetched at most once a day from the public models API to
   price your usage. The request carries nothing about you.
3. **Only when routing is on: a short description of each new user turn, sent to the
   decider.** This is the one thing TokenYard adds. Each new turn sends:

   | Field | What it is |
   |---|---|
   | `task_goal` | The first user message of the session, cut to 4,000 characters |
   | `latest_message` | The newest user message, cut to 4,000 characters |
   | `turn_count` | How many user turns so far |
   | `context_tokens` | The size of the conversation, in tokens |
   | `recent_tools` | The names of the last few tools the agent used, such as `Read` or `Bash` |
   | `tool_errors` | How many tool calls failed |

   It never includes the system prompt, files, tool inputs or tool outputs. Tool-result
   continuations reuse the turn's decision and send nothing (unless the decider failed on
   that turn, when the next request asks again). In shadow mode the decider is still asked,
   so the same data is sent.

   Shorten what is sent with `decider.send.max_chars`, and leave out tool names with
   `decider.send.include_tool_names: false`.

## Choosing a decider for privacy

| Decider | Where the turn description goes |
|---|---|
| `kev-local` | Nowhere. Kev runs on your machine, so nothing extra leaves it. |
| `openrouter` | OpenRouter, then TypeSafe. Their data policies apply. |
| `typesafe` | TypeSafe directly. Its data policy applies. |

If your code or prompts must not leave your machine beyond your main provider, use Kev:

```yaml
mode: shadow
decider:
  provider: kev-local
  timeout_ms: 2000
```

## Failing open

Whatever goes wrong inside TokenYard (the decider is slow or down, the config is broken, a
request has a shape it does not recognize, a rewrite is not safe), the request is forwarded as
the agent sent it. TokenYard never blocks or changes a request it does not understand.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
