import { existsSync } from "node:fs";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import type { UsageRecord } from "@tokenyard/gateway";

/**
 * `passed` and `failed` are grades. `pending` waits for an outside grader (SWE-bench). `error`
 * means the harness itself broke, so the attempt says nothing about the setup and is left out.
 */
export type Outcome = "passed" | "failed" | "pending" | "error";

/** Token and cost totals for one task attempt, read from the gateway's usage records. */
export interface UsageTotals {
  readonly requests: number;
  /** Requests whose response carried no usage, or whose model had no price. */
  readonly unpriced: number;
  /** What the model calls cost. */
  readonly modelCostUsd: number;
  /** What asking the decider cost. */
  readonly deciderCostUsd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly deciderCalls: number;
  /** Requests the router rewrote to another model or effort. */
  readonly routed: number;
  /** Requests that came back with an error status. */
  readonly failedRequests: number;
}

export interface TaskResult extends UsageTotals {
  readonly runId: string;
  readonly setup: string;
  readonly taskId: string;
  /** Counts from 1 when a task repeats. */
  readonly attempt: number;
  readonly startedAt: number;
  readonly wallMs: number;
  readonly outcome: Outcome;
  /** Why the attempt failed or errored, briefly. */
  readonly note?: string;
  readonly agentExitCode: number | null;
  readonly timedOut: boolean;
  /** The agent's own cost figure, when it reports one, as a cross-check. */
  readonly agentCostUsd: number | null;
  readonly agentTurns: number | null;
}

export function totalUsage(records: readonly UsageRecord[]): UsageTotals {
  let unpriced = 0;
  let modelCostUsd = 0;
  let deciderCostUsd = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let deciderCalls = 0;
  let routed = 0;
  let failedRequests = 0;
  for (const r of records) {
    if (r.costUsd === null) unpriced++;
    else modelCostUsd += r.costUsd;
    inputTokens += r.inputTokens ?? 0;
    outputTokens += r.outputTokens ?? 0;
    cacheReadTokens += r.cacheReadTokens ?? 0;
    cacheWriteTokens += r.cacheWriteTokens ?? 0;
    if (r.status >= 400 || r.status === 0 || r.error !== null) failedRequests++;
    if (r.routing?.decided) deciderCalls++;
    deciderCostUsd += r.routing?.deciderCostUsd ?? 0;
    if (r.routing?.action === "route") routed++;
  }
  return {
    requests: records.length,
    unpriced,
    modelCostUsd,
    deciderCostUsd,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    deciderCalls,
    routed,
    failedRequests,
  };
}

/** The key that identifies one attempt, for resuming a run. */
export function attemptKey(r: Pick<TaskResult, "setup" | "taskId" | "attempt">): string {
  return `${r.setup}\u0000${r.taskId}\u0000${r.attempt}`;
}

export async function readResults(file: string): Promise<TaskResult[]> {
  if (!existsSync(file)) return [];
  const text = await readFile(file, "utf8");
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, i) => {
      try {
        return JSON.parse(line) as TaskResult;
      } catch {
        throw new Error(`${file}:${i + 1}: not valid JSON`);
      }
    });
}

export async function appendResult(file: string, result: TaskResult): Promise<void> {
  await appendFile(file, `${JSON.stringify(result)}\n`);
}

/** Rewrites the whole file, for when grades arrive later. */
export async function writeResults(file: string, results: readonly TaskResult[]): Promise<void> {
  await writeFile(file, results.map((r) => `${JSON.stringify(r)}\n`).join(""));
}
