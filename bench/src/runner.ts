import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TimeRange, UsageRecord } from "@tokenyard/gateway";
import type { AgentRun } from "./agent.js";
import type { BenchConfig, Setup } from "./config.js";
import type { RunningGateway } from "./gateway.js";
import { appendResult, attemptKey, readResults, type TaskResult, totalUsage } from "./results.js";
import type { Task } from "./tasks.js";
import type { Grade, Workspace } from "./workspace.js";

/** Everything the runner reaches out to, replaceable in tests. */
export interface RunnerDeps {
  startGateway(setup: Setup, home: string, logFile: string): Promise<RunningGateway>;
  prepare(task: Task, dir: string): Promise<Workspace>;
  runAgent(
    task: Task,
    workspace: Workspace,
    gatewayUrl: string,
    files: { settingsFile: string; logFile: string },
  ): Promise<AgentRun>;
  collectPatch(workspace: Workspace): Promise<string>;
  grade(task: Task, workspace: Workspace, logFile: string): Promise<Grade>;
  readUsage(home: string, range: TimeRange): UsageRecord[];
  now(): number;
}

export interface BenchRunOptions {
  readonly runId: string;
  /** Holds results.jsonl, patches, logs and each setup's gateway data. */
  readonly runDir: string;
  readonly config: BenchConfig;
  readonly tasks: readonly Task[];
  /** Run only these setups. Default: all of them. */
  readonly setups?: readonly string[];
  /** Keep each workspace after grading, for debugging. Default false. */
  readonly keepWorkspaces?: boolean;
  /** Extra facts to store in run.json, such as the TokenYard commit. */
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly log: (line: string) => void;
  /** How long to wait after an attempt for the gateway to write its last record. Default 500. */
  readonly settleMs?: number;
}

const safe = (id: string) => id.replace(/[^\w.-]+/g, "_");

/**
 * Runs every task in every setup. For each task the setups take turns, so drift over the run
 * (provider load, time of day) affects them alike. Results are appended as they finish, and a
 * second run in the same folder skips attempts that already have a result.
 */
export async function runBench(options: BenchRunOptions, deps: RunnerDeps): Promise<TaskResult[]> {
  const { config, runDir, log } = options;
  const wanted = options.setups;
  if (wanted) {
    const unknown = wanted.filter((name) => !config.setups.some((s) => s.name === name));
    if (unknown.length > 0) throw new Error(`unknown setup(s): ${unknown.join(", ")}`);
  }
  const setups = config.setups.filter((s) => !wanted || wanted.includes(s.name));

  await mkdir(runDir, { recursive: true });
  const resultsFile = join(runDir, "results.jsonl");
  const previous = await readResults(resultsFile);
  const done = new Set(previous.map(attemptKey));

  const plan: { setup: Setup; task: Task; attempt: number }[] = [];
  for (let attempt = 1; attempt <= config.repeats; attempt++) {
    for (const task of options.tasks) {
      for (const setup of setups) {
        if (!done.has(attemptKey({ setup: setup.name, taskId: task.id, attempt }))) {
          plan.push({ setup, task, attempt });
        }
      }
    }
  }
  if (plan.length === 0) {
    log("every attempt already has a result; nothing to run");
    return previous;
  }

  await writeFile(
    join(runDir, "run.json"),
    `${JSON.stringify(
      {
        runId: options.runId,
        startedAt: new Date(deps.now()).toISOString(),
        agent: { command: config.agent.command, model: config.agent.model },
        repeats: config.repeats,
        setups: Object.fromEntries(setups.map((s) => [s.name, s.config])),
        tasks: options.tasks.map((t) => t.id),
        ...options.meta,
      },
      null,
      2,
    )}\n`,
  );
  for (const sub of ["homes", "logs", "work", "patches"]) {
    await mkdir(join(runDir, sub), { recursive: true });
  }

  const gateways = new Map<string, RunningGateway>();
  const results = [...previous];
  try {
    for (const setup of setups) {
      if (!plan.some((p) => p.setup === setup)) continue;
      const home = join(runDir, "homes", setup.name);
      const gateway = await deps.startGateway(
        setup,
        home,
        join(runDir, "logs", `${setup.name}-gateway.log`),
      );
      gateways.set(setup.name, gateway);
      log(`gateway for ${setup.name} is on ${gateway.url}`);
    }

    let index = 0;
    for (const { setup, task, attempt } of plan) {
      index++;
      const gateway = gateways.get(setup.name) as RunningGateway;
      const label = `[${index}/${plan.length}] ${setup.name} ${task.id}#${attempt}`;
      log(`${label} ...`);
      const result = await runAttempt(options, deps, { setup, task, attempt, gateway });
      results.push(result);
      await appendResult(resultsFile, result);
      const cost = result.modelCostUsd + result.deciderCostUsd;
      log(
        `${label} ${result.outcome} in ${Math.round(result.wallMs / 1000)} s, $${cost.toFixed(4)}` +
          (result.note ? ` (${result.note})` : ""),
      );
    }
  } finally {
    await Promise.all([...gateways.values()].map((g) => g.stop()));
  }
  return results;
}

async function runAttempt(
  options: BenchRunOptions,
  deps: RunnerDeps,
  current: { setup: Setup; task: Task; attempt: number; gateway: RunningGateway },
): Promise<TaskResult> {
  const { setup, task, attempt, gateway } = current;
  const name = `${safe(task.id)}-${attempt}`;
  const logs = join(options.runDir, "logs", setup.name);
  const patches = join(options.runDir, "patches", setup.name);
  await mkdir(logs, { recursive: true });
  await mkdir(patches, { recursive: true });
  const dir = join(options.runDir, "work", setup.name, name);
  const startedAt = deps.now();

  let outcome: TaskResult["outcome"] = "error";
  let note: string | undefined;
  let agent: AgentRun | undefined;
  try {
    const workspace = await deps.prepare(task, dir);
    agent = await deps.runAgent(task, workspace, gateway.url, {
      settingsFile: join(logs, `${name}.settings.json`),
      logFile: join(logs, `${name}.agent.log`),
    });
    // The patch comes first, before the hidden tests are copied into the workspace.
    await writeFile(join(patches, `${name}.diff`), await deps.collectPatch(workspace));
    const grade = await deps.grade(task, workspace, join(logs, `${name}.check.log`));
    outcome = grade.outcome;
    note = grade.note;
    if (agent.timedOut) note = `agent timed out${note ? `; ${note}` : ""}`;
    else if (agent.exitCode !== 0)
      note = `agent exited with ${agent.exitCode}${note ? `; ${note}` : ""}`;
  } catch (error) {
    outcome = "error";
    note = error instanceof Error ? error.message.split("\n")[0] : String(error);
  } finally {
    if (!options.keepWorkspaces) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  const ended = deps.now();
  await new Promise((resolve) => setTimeout(resolve, options.settleMs ?? 500));
  const until = deps.now() + 1;
  const usage = totalUsage(deps.readUsage(gateway.home, { since: startedAt, until }));
  return {
    runId: options.runId,
    setup: setup.name,
    taskId: task.id,
    attempt,
    startedAt,
    wallMs: ended - startedAt,
    outcome,
    ...(note !== undefined && { note }),
    agentExitCode: agent?.exitCode ?? null,
    timedOut: agent?.timedOut ?? false,
    agentCostUsd: agent?.costUsd ?? null,
    agentTurns: agent?.turns ?? null,
    ...usage,
  };
}
