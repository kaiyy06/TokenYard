# FAQ

### Will it make my agent worse?

It is built not to. Routing is off until you add a `config.yaml`, shadow mode changes
nothing, and in route mode moving to a smaller model needs a new task, a confident decider
and cache math that favors the switch. The benchmark in [`bench/`](../bench) measures the
pass rate with and without routing, and v1.0 ships only if routing stays within 2 points of
the baseline. Every result is published, including the ones that fail.

### How much will I save?

It depends on your work. Sessions full of small, separate tasks save the most; long,
single-task sessions on a hard problem save little, because TokenYard will not give up a warm
cache for a cheaper model. Run shadow mode for a few days and `tokenyard stats` shows the
estimate for your own sessions before anything changes.

### What does the decider cost?

Jev costs about $0.04 per million input tokens and nothing for output. A turn description is
a few hundred tokens, so it is a tiny fraction of a cent per user turn, and continuations cost
nothing. `tokenyard stats` shows the decider's total cost and latency. A local Kev costs
nothing.

### Does it add latency?

Only on a new user turn, by the decider's response time (a few hundred milliseconds hosted,
about a second for Kev on a CPU). Continuations and streaming are not slowed. The decider has
a hard time budget (800 ms by default), after which the request goes through unchanged.

### Does it see my code?

The gateway sees your requests, since it forwards them, but stores no text. The decider sees a
short excerpt of each new user message, never files or tool output. See
[privacy.md](privacy.md), and use Kev to keep everything on your machine.

### I pinned a model. Will TokenYard change it?

No. Only requests for one of the three tier models are routed. Any other model is treated as
your choice. If you switch models in the middle of a session, TokenYard starts over from your
choice.

### Can I use my Claude Pro or Max subscription?

Not in v1. TokenYard targets API keys and OpenRouter keys.

### Does it work with OpenRouter as the provider?

Yes, for OpenAI-format traffic: `tokenyard start --openai-upstream https://openrouter.ai/api`.
Prices come from OpenRouter's public list either way.

### How do I turn it off?

Set `mode: off` (or delete `config.yaml`) to pass everything through while still recording
usage. `tokenyard init --undo` points your agents back at their providers.

### Where is my data?

`~/.tokenyard` (or `$TOKENYARD_HOME`): `usage.db`, `pricing.json` and your `config.yaml`.
Delete the folder to remove everything. Export your records with
`tokenyard stats --since all --export csv`.
