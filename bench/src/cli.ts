#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { openSqliteStore } from "@tokenyard/gateway";

import { runClaudeCode } from "./agent.js";
import { loadBenchConfig } from "./config.js";
import { startSetupGateway } from "./gateway.js";
import { formatReport, summarizeRun } from "./report.js";
import { readResults, writeResults } from "./results.js";
import { type RunnerDeps, runBench } from "./runner.js";
import {
  applyGrades,
  buildPredictions,
  loadInstances,
  parseIdList,
  predictionName,
  sampleIds,
  toTasks,
} from "./swebench.js";
import { loadSuite, selectTasks, type Task } from "./tasks.js";
import { collectPatch, gradeWorkspace, prepareWorkspace } from "./workspace.js";

// node:sqlite is still flagged experimental on Node 22. Hide that one notice, keep the rest.
process.removeAllListeners("warning");
process.on("warning", (warning) => {
  if (warning.name === "ExperimentalWarning" && /sqlite/i.test(warning.message)) return;
  console.error(`${warning.name}: ${warning.message}`);
});

const BENCH_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(BENCH_ROOT, "..");

const HELP = `tokenyard-bench: run coding tasks with and without TokenYard routing and compare

Usage:
  tokenyard-bench run (--suite <name|dir> | --swebench <instances.jsonl>) [options]
  tokenyard-bench report <run-dir>
  tokenyard-bench swebench sample <instances.jsonl> [--n 50] [--seed 1]
  tokenyard-bench swebench predictions <run-dir>
  tokenyard-bench swebench import <run-dir> <report.json> --setup <name> [--attempt 1]

run options:
  --suite <name|dir>      A folder of local tasks; a bare name means bench/suites/<name>
  --swebench <file>       SWE-bench instances as JSONL; use with --ids
  --ids <file>            Task ids to run, one per line
  --tasks <a,b>           Only these task ids
  --limit <n>             Only the first n tasks
  --setups <a,b>          Only these setups (default: all in the config)
  --config <file>         Default bench/bench.config.yaml
  --run-id <id>           Default <date>-<suite>; reuse one to resume an interrupted run
  --results <dir>         Default bench/results
  --tokenyard <file>      The built CLI (default packages/cli/dist/cli.mjs)
  --keep-workspaces       Keep each task's files after grading

Every attempt costs real money: the agent runs against your provider account.
`;

function out(text: string): void {
  process.stdout.write(text);
}

function list(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function gitCommit(): { commit: string; dirty: boolean } | undefined {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
  if (head.status !== 0) return undefined;
  const status = spawnSync("git", ["status", "--porcelain"], { cwd: REPO_ROOT, encoding: "utf8" });
  return { commit: head.stdout.trim(), dirty: status.stdout.trim() !== "" };
}

async function runCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      suite: { type: "string" },
      swebench: { type: "string" },
      ids: { type: "string" },
      tasks: { type: "string" },
      limit: { type: "string" },
      setups: { type: "string" },
      config: { type: "string" },
      "run-id": { type: "string" },
      results: { type: "string" },
      tokenyard: { type: "string" },
      "keep-workspaces": { type: "boolean", default: false },
    },
    strict: true,
  });
  if ((values.suite === undefined) === (values.swebench === undefined)) {
    throw new Error("give exactly one of --suite or --swebench");
  }
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw new Error(`invalid --limit "${values.limit}"`);
  }

  const config = await loadBenchConfig(values.config ?? join(BENCH_ROOT, "bench.config.yaml"));
  let tasks: Task[];
  let suiteName: string;
  if (values.suite !== undefined) {
    const named = join(BENCH_ROOT, "suites", values.suite);
    const dir = existsSync(named) ? named : resolve(values.suite);
    suiteName = basename(dir);
    tasks = await loadSuite(dir);
  } else {
    const file = resolve(values.swebench as string);
    suiteName = values.ids ? basename(values.ids).replace(/\.[^.]+$/, "") : "swebench";
    let instances = await loadInstances(file);
    if (values.ids) {
      const ids = new Set(parseIdList(await readFile(values.ids, "utf8")));
      instances = instances.filter((i) => ids.has(i.instance_id));
      if (instances.length !== ids.size) {
        throw new Error(`${ids.size - instances.length} id(s) in ${values.ids} are not in ${file}`);
      }
    }
    tasks = toTasks(instances);
  }
  tasks = selectTasks(tasks, {
    ...(values.tasks !== undefined && { only: list(values.tasks) as string[] }),
    ...(limit !== undefined && { limit }),
  });

  const cliPath = resolve(
    values.tokenyard ?? join(REPO_ROOT, "packages", "cli", "dist", "cli.mjs"),
  );
  if (!existsSync(cliPath)) throw new Error(`${cliPath} not found; run pnpm build first`);

  const runId = values["run-id"] ?? `${new Date().toISOString().slice(0, 10)}-${suiteName}`;
  const runDir = join(resolve(values.results ?? join(BENCH_ROOT, "results")), runId);
  const cacheDir = join(BENCH_ROOT, ".cache", "repos");

  const deps: RunnerDeps = {
    startGateway: (setup, home, logFile) => startSetupGateway(setup, { cliPath, home, logFile }),
    prepare: (task, dir) => prepareWorkspace(task, dir, cacheDir),
    runAgent: (task, workspace, gatewayUrl, files) =>
      runClaudeCode(config.agent, {
        prompt: task.prompt,
        cwd: workspace.dir,
        gatewayUrl,
        ...files,
      }),
    collectPatch,
    grade: gradeWorkspace,
    readUsage: (home, range) => {
      const store = openSqliteStore(join(home, "usage.db"));
      try {
        return store.list(range);
      } finally {
        store.close();
      }
    },
    now: () => Date.now(),
  };

  const setups = list(values.setups);
  out(`run ${runId}: ${tasks.length} task(s), results in ${runDir}\n`);
  const results = await runBench(
    {
      runId,
      runDir,
      config,
      tasks,
      ...(setups && { setups }),
      keepWorkspaces: values["keep-workspaces"],
      meta: {
        suite: suiteName,
        tokenyard: gitCommit(),
        node: process.version,
        platform: process.platform,
      },
      log: (line) => out(`${line}\n`),
    },
    deps,
  );
  await writeReport(runDir, results);
  out(`\nwrote ${join(runDir, "REPORT.md")}\n`);
  if (results.some((r) => r.outcome === "pending")) {
    out(
      `some attempts wait for SWE-bench grades; next: tokenyard-bench swebench predictions ${runDir}\n`,
    );
  }
  return 0;
}

async function writeReport(runDir: string, results: Awaited<ReturnType<typeof readResults>>) {
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(await readFile(join(runDir, "run.json"), "utf8")) as Record<string, unknown>;
  } catch {}
  const agent = meta.agent as { model?: string } | undefined;
  const text = formatReport(summarizeRun(results), {
    runId: typeof meta.runId === "string" ? meta.runId : basename(runDir),
    ...(agent?.model && { agentModel: agent.model }),
    ...(typeof meta.suite === "string" && { suite: meta.suite }),
    ...(typeof meta.repeats === "number" && { repeats: meta.repeats }),
  });
  await writeFile(join(runDir, "REPORT.md"), text);
  return text;
}

async function reportCommand(argv: string[]): Promise<number> {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true });
  const [dir] = positionals;
  if (!dir) throw new Error("give the run folder: tokenyard-bench report <run-dir>");
  const runDir = resolve(dir);
  const results = await readResults(join(runDir, "results.jsonl"));
  if (results.length === 0) throw new Error(`${runDir} has no results.jsonl`);
  out(`${await writeReport(runDir, results)}\n`);
  return 0;
}

async function swebenchCommand(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    options: {
      n: { type: "string", default: "50" },
      seed: { type: "string", default: "1" },
      setup: { type: "string" },
      attempt: { type: "string", default: "1" },
    },
    allowPositionals: true,
    strict: true,
  });

  if (sub === "sample") {
    const [file] = positionals;
    if (!file) throw new Error("give the instances file");
    const n = Number(values.n);
    const seed = Number(values.seed);
    if (!Number.isInteger(n) || n < 1) throw new Error(`invalid --n "${values.n}"`);
    if (!Number.isInteger(seed)) throw new Error(`invalid --seed "${values.seed}"`);
    const ids = sampleIds(await loadInstances(file), n, seed);
    out(`# ${ids.length} instances from ${basename(file)}, seed ${seed}\n${ids.join("\n")}\n`);
    return 0;
  }

  const [dir, reportFile] = positionals;
  if (!dir) throw new Error("give the run folder");
  const runDir = resolve(dir);
  const resultsFile = join(runDir, "results.jsonl");
  const results = await readResults(resultsFile);

  if (sub === "predictions") {
    const target = join(runDir, "predictions");
    await mkdir(target, { recursive: true });
    const pairs = [...new Set(results.map((r) => `${r.setup}\u0000${r.attempt}`))];
    for (const pair of pairs) {
      const [setup, attempt] = pair.split("\u0000") as [string, string];
      const name = predictionName(setup, Number(attempt));
      const file = join(target, `${name}.jsonl`);
      await writeFile(file, await buildPredictions(runDir, results, setup, Number(attempt)));
      out(
        `${file}\n  grade it: python -m swebench.harness.run_evaluation ` +
          `--dataset_name princeton-nlp/SWE-bench_Verified --predictions_path "${file}" --run_id ${name}\n` +
          `  then: tokenyard-bench swebench import "${runDir}" ${name}.${name}.json --setup ${setup}` +
          (attempt === "1" ? "" : ` --attempt ${attempt}`) +
          "\n",
      );
    }
    return 0;
  }

  if (sub === "import") {
    if (!reportFile || !values.setup) {
      throw new Error(
        "usage: tokenyard-bench swebench import <run-dir> <report.json> --setup <name>",
      );
    }
    const attempt = Number(values.attempt);
    const report = JSON.parse(await readFile(reportFile, "utf8")) as unknown;
    const { results: updated, graded } = applyGrades(results, report, values.setup, attempt);
    await writeResults(resultsFile, updated);
    await writeReport(runDir, updated);
    out(`graded ${graded} attempt(s) of ${values.setup}; report rewritten\n`);
    return 0;
  }

  throw new Error(`unknown swebench command "${sub ?? ""}" (use sample, predictions or import)`);
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (
    command === undefined ||
    command === "-h" ||
    command === "--help" ||
    rest.includes("--help")
  ) {
    out(HELP);
    return command === undefined ? 1 : 0;
  }
  switch (command) {
    case "run":
      return runCommand(rest);
    case "report":
      return reportCommand(rest);
    case "swebench":
      return swebenchCommand(rest);
    default:
      process.stderr.write(`unknown command "${command}"\n\n${HELP}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
