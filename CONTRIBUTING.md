# Contributing to TokenYard

Thanks for helping. Bug reports, benchmark results from your own work, and pull requests are
all welcome.

## Ground rules

TokenYard sits in the path of every request a coding agent makes, so a few rules come first:

- **Fail open.** Any error inside TokenYard must end with the request forwarded as the agent
  sent it. New code paths need a test that shows this.
- **Never store prompt content or keys.** Usage records hold counts and decisions only.
- **Streams stay byte for byte.** Responses are passed through unchanged and never buffered.
- **Protect the prompt cache.** A change that switches models more often needs benchmark
  numbers, not just reasoning.

## Setup

You need Node 22.5 or newer and pnpm (`corepack enable` gives you the right version).

```sh
pnpm install
pnpm build         # builds every package
pnpm test          # unit tests, no network
pnpm lint          # Biome
pnpm typecheck
```

`pnpm test:live` calls the real decider APIs and costs a little money. Put
`OPENROUTER_API_KEY` in a `.env` file (see `.env.example`) to run it.

## Layout

| Folder | What it is |
|---|---|
| `packages/decider` | `@tokenyard/decider`, a typed client for the `/v1/systemone` API |
| `packages/gateway` | `@tokenyard/gateway`: the proxy, usage records, pricing and routing |
| `packages/cli` | `tokenyard`, the command line |
| `packages/recorder` | A private tool that records real agent traffic as test fixtures |
| `bench` | The benchmark harness and its task suites |
| `fixtures` | Scrubbed real traffic that the gateway tests replay |
| `docs` | User documentation |

## Fixtures from real traffic

The gateway tests replay real Claude Code and Codex traffic. To add a scenario, record it with
`pnpm record`, then scrub it with `pnpm scrub` (see
[packages/recorder](packages/recorder/README.md)). Raw captures contain your prompts and code:
never commit anything under `captures/`, only scrubbed output under `fixtures/`.

## Pull requests

- Keep each pull request to one change, and each commit to one logical step.
- Use [Conventional Commits](https://www.conventionalcommits.org): `feat(gateway): ...`,
  `fix(cli): ...`, `docs: ...`, `test: ...`, `chore: ...`.
- Add or update tests with the change.
- If the change affects a published package (`tokenyard`, `@tokenyard/gateway`,
  `@tokenyard/decider`), add a changeset with `pnpm changeset` and describe the change for
  users.
- CI runs lint, typecheck, build and tests on Windows, macOS and Linux.

## Benchmark results

Ran the benchmark on your own tasks or hardware? Open an issue with the run's `REPORT.md` and
`run.json`. Results that show TokenYard doing worse are just as useful as the good ones.

## Code of conduct

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).
