# How routing works

TokenYard sits between your coding agent and your model provider. For each new thing you ask
the agent, it asks a small decision model which tier of model and how much reasoning the step
needs, then sends the request there. It never makes a request it cannot make safely: when
anything is unclear, the request goes through exactly as the agent sent it.

## The three tiers

Routing works with three tiers per provider. The defaults for Anthropic:

| Tier | Default model | Meant for |
|---|---|---|
| `fast` | `claude-haiku-5-5` | Trivial edits, lookups, renames, formatting, simple questions |
| `standard` | `claude-sonnet-5-5` | Typical feature work, bug fixes, tests, refactors in a few files |
| `frontier` | `claude-opus-5-5` | Architecture, hard debugging, multi-file reasoning, ambiguous specs |

OpenAI-format traffic is routed only once you name its three models in `config.yaml`, since
OpenAI model names change too often to guess.

A request is only routed when the model it asks for is one of the tier models. Anything else
is treated as your explicit choice and left alone.

## What happens to a request

1. **Find the session.** The agent's own session id is used when it sends one. Otherwise the
   session is a hash of the system prompt and the first user message, which stay the same for
   a whole conversation. Only the hash is kept.
2. **Leave the agent's own calls alone.** A request for the `fast` model at the start of a
   session is the agent's own background work (titles, summaries) and passes through.
3. **New user turn, or a continuation?** When the newest message is a tool result, the agent
   is in the middle of a step, so the request reuses the decision already made for this turn.
   That costs nothing and keeps the model steady while the agent works.
4. **Ask the decider.** For a new user turn, the decider gets a short description of the turn
   (see [privacy.md](privacy.md)) and three questions in one call: which tier, how much
   effort (none, low, medium, high), and whether this is a new, unrelated task. The call has a
   time budget (800 ms by default); past it, or on any error, the request goes through
   unchanged.
5. **Apply the policy** (below), which may keep the current model even when the decider
   suggests another.
6. **Rewrite and forward.** Only the `model` field, and the effort field when the agent
   already set one, change. Everything else is forwarded byte for byte, and the response
   streams back unchanged.
7. **Record** the request's tokens, cost and decision, plus what the other option would have
   cost, for `tokenyard stats`.

## The policy: up is easy, down is careful

Moving to a bigger model or more effort is allowed whenever the decider is reasonably sure
(confidence 0.5 or more). A harder step should get a stronger model straight away.

Moving down needs all three of:

- the decider thinks this is a **new task** (probability above 0.7),
- it is **confident** about the smaller choice (0.75 or more), and
- the **cache math** says the switch pays for itself.

### Why the cache matters

Providers cache the start of a long prompt. Reading it from the cache costs about a tenth of
the normal input price, but the cache belongs to one model. Switching models, or changing the
effort or thinking settings, starts a new cache that has to be written again at full price or
more.

So in a long session, switching to a cheaper model can cost more than it saves. TokenYard
weighs it:

```
stay   = context tokens × current model's cache-read price
switch = context tokens × new model's cache-write price
saving per turn = context tokens × (current cache-read price − new cache-read price)
                  + reasoning tokens saved by lower effort

switch only if  saving per turn × expected remaining turns  >  switch − stay
```

`expected_remaining_turns` defaults to 8. At the start of a session there is no cache to lose,
so the decider's choice applies freely.

If the user changes the model themselves mid-session, TokenYard drops its decision and starts
again from the user's choice.

## Models that cannot take the request

Current agents send adaptive thinking and an effort setting with every request. Claude models
older than 4.6 (such as Haiku 4.5) reject both. If you map a tier to one of those models,
TokenYard will not send it such a request: it forwards the original instead and records
"could not rewrite request". Shadow mode applies the same check.

Thinking blocks from earlier turns are passed through untouched. The Anthropic API ignores, at
no charge, any block the current model cannot read, so nothing needs stripping when the model
changes.

## Shadow mode first

`mode: shadow` runs everything above but forwards every request unchanged, and records what it
would have done and what that would have cost. Run it for a few days, then check
`tokenyard stats`:

- the routing mix: how many turns would have gone to each tier,
- the decider's latency and cost,
- the estimated saving.

Switch to `mode: route` when the decisions look sensible. `mode: off`, or no `config.yaml` at
all, turns routing off completely.

To see how the decider judges a single message, without the gateway:

```sh
tokenyard decide "rename the config loader to loadSettings"
tokenyard decide "why does the cache hit rate drop after deploys?" --goal "debug the cache"
```

## Configuration

`~/.tokenyard/config.yaml`, with every default:

```yaml
mode: shadow                    # off | shadow | route
decider:
  provider: openrouter          # openrouter | typesafe | kev-local
  # model, base_url and api_key_env default from the provider
  timeout_ms: 800
  send: { max_chars: 4000, include_tool_names: true }
policy:
  upgrade_min_confidence: 0.5
  downgrade_min_confidence: 0.75
  task_changed_threshold: 0.7
  expected_remaining_turns: 8
tiers:
  anthropic: { fast: claude-haiku-5-5, standard: claude-sonnet-5-5, frontier: claude-opus-5-5 }
  # openai: { fast: ..., standard: ..., frontier: ... }
```

Unknown keys are rejected, and `tokenyard doctor` reports any problem in the file.

## Deciders

| Provider | Model | Runs | Key |
|---|---|---|---|
| `openrouter` (default) | `typesafe/jev-1.13` | Hosted | `OPENROUTER_API_KEY` |
| `typesafe` | `jev-1.13` | Hosted | `TYPESAFE_API_KEY` |
| `kev-local` | Kev | On your machine | none |

Any service that speaks the `/v1/systemone` API works: set `base_url`, `model` and
`api_key_env`. To run Kev locally:

```sh
uv run --extra serve python -m kev.serve --run jaredpalmer/kev-4b --port 8009
```

A local decider is slower on a CPU (about a second), so raise `timeout_ms` to 2000 or more.
