# Setting up each agent

`tokenyard init` does all of this for you, keeps a backup of every file it changes, and
`tokenyard init --undo` takes it back out. This page shows what it changes, so you can do it
by hand or check it.

TokenYard supports API keys and OpenRouter keys. Subscription logins (Claude Pro or Max,
ChatGPT sign-in) are not supported in v1.

## Claude Code

`~/.claude/settings.json`:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8787"
  }
}
```

To try it once without changing any settings:

```sh
ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude
```

Claude Code asks for its main model (Opus or Sonnet) and makes its own small background calls
on Haiku. With routing on, the main model's requests are routed and the background calls pass
through.

## Codex CLI

`~/.codex/config.toml`, in a block TokenYard marks so it can remove it again:

```toml
model_provider = "tokenyard"

[model_providers.tokenyard]
name = "TokenYard"
base_url = "http://127.0.0.1:8787/v1"
env_key = "OPENAI_API_KEY"
wire_api = "responses"
```

Codex reads the key from `OPENAI_API_KEY`, so set it. To try it once:

```sh
OPENAI_BASE_URL=http://127.0.0.1:8787/v1 codex
```

OpenAI traffic is only routed once you set `tiers.openai` in `config.yaml`; until then it is
recorded and passed through.

## OpenCode

`~/.config/opencode/opencode.json`:

```json
{
  "provider": {
    "anthropic": { "options": { "baseURL": "http://127.0.0.1:8787/v1" } },
    "openai": { "options": { "baseURL": "http://127.0.0.1:8787/v1" } }
  }
}
```

## Other providers

TokenYard forwards Anthropic-format requests to `https://api.anthropic.com` and OpenAI-format
requests to `https://api.openai.com` by default. Point either somewhere else with
`tokenyard start --anthropic-upstream <url>` or `--openai-upstream <url>`, for example
`--openai-upstream https://openrouter.ai/api`. Requests are never translated between formats.

## Checking it works

```sh
tokenyard start          # in one terminal
tokenyard doctor         # in another: checks Node, config.yaml, the decider key and each agent
```

Use your agent for a moment, then run `tokenyard stats`. Every request should show up there.
