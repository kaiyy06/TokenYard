import type { TaskResult } from "../src/results.js";

/** A result with every number at zero, so a test sets only what it checks. */
export function result(
  over: Partial<TaskResult> & Pick<TaskResult, "setup" | "taskId">,
): TaskResult {
  return {
    runId: "r",
    attempt: 1,
    startedAt: 0,
    wallMs: 1000,
    outcome: "passed",
    agentExitCode: 0,
    timedOut: false,
    agentCostUsd: null,
    agentTurns: null,
    requests: 1,
    unpriced: 0,
    modelCostUsd: 0,
    deciderCostUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    deciderCalls: 0,
    routed: 0,
    failedRequests: 0,
    ...over,
  };
}
