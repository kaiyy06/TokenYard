# TokenYard benchmark

Runs real coding tasks with Claude Code three ways and compares them:

| Setup | What it is |
|---|---|
| `baseline` | Claude Code through the gateway with routing off. Requests are forwarded unchanged. |
| `jev` | Routing on, decided by TypeSafe Jev through OpenRouter. |
| `kev` | Routing on, decided by Kev running on your machine. |

Every setup, the baseline included, goes through its own TokenYard gateway, so tokens and
cost are measured the same way for all three. For each task the setups take turns, so changes
over a long run (provider load, time of day) hit them alike. Results are written after every
attempt; an interrupted run picks up where it stopped when you run it again with the same
`--run-id`.

**The launch gate:** a setup passes when it costs less than the baseline and its pass rate is
no more than 2 percentage points lower, on the attempts graded in both. Every run is published
with its report, including the runs that fail the gate.

## Cost and safety

Each attempt runs Claude Code against your own provider account and costs real money. The
agent runs with `--dangerously-skip-permissions`, because a headless run cannot answer
permission prompts: run the benchmark in a VM or container you do not mind it changing.

## Requirements

- Node 22.5 or newer, pnpm, git.
- Claude Code (`claude`) on the PATH, signed in with an API key (`ANTHROPIC_API_KEY`).
- `OPENROUTER_API_KEY` for the `jev` setup.
- For the `kev` setup, Kev served locally on port 8009:
  `uv run --extra serve python -m kev.serve --run jaredpalmer/kev-4b --port 8009`.
  Leave it out with `--setups baseline,jev`.
- For SWE-bench: Python with `pip install swebench`, and Docker for its grader.

## The smoke suite

Six small JavaScript tasks in [`suites/smoke`](suites/smoke), graded by hidden tests. A full
run takes a few minutes and checks that routing does not break easy and medium work. It is too
small to prove savings.

```sh
pnpm bench run --suite smoke
```

## SWE-bench Verified

The main benchmark is a fixed sample of 50 SWE-bench Verified tasks. Claude Code works on a
checkout of each repository; the harness saves its patch; SWE-bench's own grader decides
whether the issue is resolved.

```sh
# 1. Get the dataset (once).
python -c "from datasets import load_dataset; load_dataset('princeton-nlp/SWE-bench_Verified', split='test').to_json('bench/.cache/swebench-verified.jsonl')"

# 2. Draw the sample. The same seed always gives the same 50 ids; commit the list.
node bench/dist/cli.mjs swebench sample bench/.cache/swebench-verified.jsonl --n 50 --seed 1 \
  > bench/suites/swebench-verified-50.txt

# 3. Run every setup (resumable: rerun with the same --run-id).
pnpm bench run --swebench bench/.cache/swebench-verified.jsonl \
  --ids bench/suites/swebench-verified-50.txt --run-id 2026-12-swebench-50

# 4. Write the predictions and grade each setup with SWE-bench (prints the exact commands).
node bench/dist/cli.mjs swebench predictions bench/results/2026-12-swebench-50

# 5. Import each setup's grades; the report is rewritten each time.
node bench/dist/cli.mjs swebench import bench/results/2026-12-swebench-50 \
  tokenyard-jev.tokenyard-jev.json --setup jev
```

## Commands

```
tokenyard-bench run (--suite <name|dir> | --swebench <file> --ids <file>) [options]
  --tasks a,b        only these task ids
  --limit n          only the first n tasks
  --setups a,b       only these setups
  --config <file>    default bench/bench.config.yaml
  --run-id <id>      default <date>-<suite>
  --keep-workspaces  keep each task's files, for debugging
tokenyard-bench report <run-dir>        rewrite REPORT.md from results.jsonl
tokenyard-bench swebench sample | predictions | import
```

## What a run leaves behind

```
bench/results/<run-id>/
  run.json        the config, task list, TokenYard commit, Node version and platform
  results.jsonl   one line per attempt: outcome, cost, tokens, routing, wall time
  REPORT.md       the tables below, regenerated from results.jsonl
  patches/        each attempt's diff
  predictions/    SWE-bench prediction files
  homes/ logs/ work/   gateway data, agent logs and workspaces (not committed)
```

`run.json`, `results.jsonl`, `REPORT.md` and `patches/` are what gets published. Usage
records hold token counts and decisions, never prompt text.

## Writing a task

A task is a folder with a `task.yaml`, a `repo/` folder with the starting files, and an
optional `check/` folder with hidden tests:

```yaml
tier: standard        # fast | standard | frontier: what a careful person would pick
prompt: |
  What the agent is asked to do.
check: node --test .tokenyard-check/*.test.mjs   # exit code 0 means passed
```

The workspace is a fresh git repository made from `repo/`. After the agent finishes, its diff
is saved, `check/` is copied to `.tokenyard-check/`, and `check` runs in the workspace.

## Changing the setups

[`bench.config.yaml`](bench.config.yaml) lists the agent, the number of attempts per task and
the setups. Each setup is a TokenYard `config.yaml`, so anything the gateway accepts can be
compared, for example a stricter `downgrade_min_confidence`. The baseline must have
`mode: off`.
