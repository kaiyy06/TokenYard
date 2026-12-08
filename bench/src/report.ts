import { BASELINE } from "./config.js";
import type { TaskResult } from "./results.js";

/** The launch gate: the pass rate may drop by at most this many percentage points. */
export const MAX_PASS_RATE_DROP_POINTS = 2;

export interface SetupSummary {
  readonly setup: string;
  readonly attempts: number;
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
  readonly errors: number;
  /** Passed over graded attempts. Null when nothing is graded yet. */
  readonly passRate: number | null;
  /** Model and decider cost of every attempt that was not a harness error. */
  readonly costUsd: number;
  readonly deciderCostUsd: number;
  readonly costPerTaskUsd: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly requests: number;
  /** Share of requests the router rewrote. */
  readonly routedShare: number | null;
  readonly unpricedRequests: number;
  readonly medianWallMs: number | null;
}

export interface Comparison {
  readonly setup: string;
  /** Attempts graded in both this setup and the baseline; the comparison uses only these. */
  readonly pairs: number;
  readonly baselinePassRate: number | null;
  readonly passRate: number | null;
  /** This setup's pass rate minus the baseline's, in percentage points. */
  readonly passRateDeltaPoints: number | null;
  readonly baselineCostUsd: number;
  readonly costUsd: number;
  /** Relative change in cost: -0.4 means 40% cheaper. */
  readonly costChange: number | null;
  readonly gate: "pass" | "fail" | "pending";
  readonly gateReason: string;
}

export interface TaskCell {
  readonly passed: number;
  readonly graded: number;
  readonly pending: number;
  readonly errors: number;
  readonly meanCostUsd: number | null;
}

export interface RunSummary {
  readonly setups: readonly SetupSummary[];
  readonly comparisons: readonly Comparison[];
  readonly tasks: readonly { readonly taskId: string; readonly cells: Record<string, TaskCell> }[];
}

const cost = (r: TaskResult) => r.modelCostUsd + r.deciderCostUsd;
const graded = (r: TaskResult) => r.outcome === "passed" || r.outcome === "failed";

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

function summarizeSetup(setup: string, rows: readonly TaskResult[]): SetupSummary {
  const counted = rows.filter((r) => r.outcome !== "error");
  const passed = rows.filter((r) => r.outcome === "passed").length;
  const failed = rows.filter((r) => r.outcome === "failed").length;
  const requests = counted.reduce((n, r) => n + r.requests, 0);
  const total = counted.reduce((n, r) => n + cost(r), 0);
  const sum = (key: keyof TaskResult) =>
    counted.reduce((n, r) => n + ((r[key] as number | undefined) ?? 0), 0);
  return {
    setup,
    attempts: rows.length,
    passed,
    failed,
    pending: rows.filter((r) => r.outcome === "pending").length,
    errors: rows.length - counted.length,
    passRate: passed + failed > 0 ? passed / (passed + failed) : null,
    costUsd: total,
    deciderCostUsd: sum("deciderCostUsd"),
    costPerTaskUsd: counted.length > 0 ? total / counted.length : null,
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    cacheReadTokens: sum("cacheReadTokens"),
    cacheWriteTokens: sum("cacheWriteTokens"),
    requests,
    routedShare: requests > 0 ? sum("routed") / requests : null,
    unpricedRequests: sum("unpriced"),
    medianWallMs: median(counted.map((r) => r.wallMs)),
  };
}

function compare(
  setup: string,
  rows: readonly TaskResult[],
  base: readonly TaskResult[],
): Comparison {
  const key = (r: TaskResult) => `${r.taskId}\u0000${r.attempt}`;
  const baseByKey = new Map(base.map((r) => [key(r), r]));
  const pairs: [TaskResult, TaskResult][] = [];
  let pending = 0;
  for (const r of rows) {
    const b = baseByKey.get(key(r));
    if (!b) continue;
    if (r.outcome === "pending" || b.outcome === "pending") pending++;
    else if (graded(r) && graded(b)) pairs.push([b, r]);
  }
  const rate = (side: 0 | 1) =>
    pairs.length > 0
      ? pairs.filter((p) => p[side].outcome === "passed").length / pairs.length
      : null;
  const baselinePassRate = rate(0);
  const passRate = rate(1);
  const baselineCostUsd = pairs.reduce((n, [b]) => n + cost(b), 0);
  const costUsd = pairs.reduce((n, [, r]) => n + cost(r), 0);
  const passRateDeltaPoints =
    passRate !== null && baselinePassRate !== null ? (passRate - baselinePassRate) * 100 : null;
  const costChange = baselineCostUsd > 0 ? (costUsd - baselineCostUsd) / baselineCostUsd : null;

  let gate: Comparison["gate"];
  let gateReason: string;
  if (pending > 0) {
    gate = "pending";
    gateReason = `${pending} attempt(s) still waiting for grades`;
  } else if (pairs.length === 0 || passRateDeltaPoints === null || costChange === null) {
    gate = "fail";
    gateReason = "no attempts graded in both this setup and the baseline";
  } else if (passRateDeltaPoints < -MAX_PASS_RATE_DROP_POINTS) {
    gate = "fail";
    gateReason = `pass rate fell ${(-passRateDeltaPoints).toFixed(1)} points (limit ${MAX_PASS_RATE_DROP_POINTS})`;
  } else if (costChange >= 0) {
    gate = "fail";
    gateReason = "cost did not go down";
  } else {
    gate = "pass";
    gateReason = `cost ${(costChange * 100).toFixed(1)}%, pass rate ${signed(passRateDeltaPoints)} points`;
  }
  return {
    setup,
    pairs: pairs.length,
    baselinePassRate,
    passRate,
    passRateDeltaPoints,
    baselineCostUsd,
    costUsd,
    costChange,
    gate,
    gateReason,
  };
}

function signed(n: number, digits = 1): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(digits)}`;
}

/** Totals per setup, each setup against the baseline, and a row per task. */
export function summarizeRun(results: readonly TaskResult[]): RunSummary {
  const names = [...new Set(results.map((r) => r.setup))].sort((a, b) =>
    a === BASELINE ? -1 : b === BASELINE ? 1 : 0,
  );
  const bySetup = new Map(names.map((n) => [n, results.filter((r) => r.setup === n)]));
  const base = bySetup.get(BASELINE) ?? [];
  const taskIds = [...new Set(results.map((r) => r.taskId))];

  return {
    setups: names.map((n) => summarizeSetup(n, bySetup.get(n) ?? [])),
    comparisons: names
      .filter((n) => n !== BASELINE && base.length > 0)
      .map((n) => compare(n, bySetup.get(n) ?? [], base)),
    tasks: taskIds.map((taskId) => ({
      taskId,
      cells: Object.fromEntries(
        names.map((n) => {
          const rows = (bySetup.get(n) ?? []).filter((r) => r.taskId === taskId);
          const counted = rows.filter((r) => r.outcome !== "error");
          const cell: TaskCell = {
            passed: rows.filter((r) => r.outcome === "passed").length,
            graded: rows.filter(graded).length,
            pending: rows.filter((r) => r.outcome === "pending").length,
            errors: rows.length - counted.length,
            meanCostUsd:
              counted.length > 0 ? counted.reduce((s, r) => s + cost(r), 0) / counted.length : null,
          };
          return [n, cell];
        }),
      ),
    })),
  };
}

const usd = (n: number | null) =>
  n === null ? "n/a" : n >= 10 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`;
const pctOf = (n: number | null, digits = 1) =>
  n === null ? "n/a" : `${(n * 100).toFixed(digits)}%`;
const tokens = new Intl.NumberFormat("en-US");

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

function cellText(cell: TaskCell | undefined): string {
  if (!cell) return "";
  const parts: string[] = [];
  if (cell.graded > 0) {
    parts.push(
      cell.graded === 1 ? (cell.passed ? "pass" : "fail") : `${cell.passed}/${cell.graded}`,
    );
  }
  if (cell.pending > 0) parts.push("pending");
  if (cell.errors > 0) parts.push(`${cell.errors} error`);
  if (cell.meanCostUsd !== null) parts.push(usd(cell.meanCostUsd));
  return parts.join(" ");
}

export interface ReportMeta {
  readonly runId: string;
  readonly agentModel?: string;
  readonly suite?: string;
  readonly repeats?: number;
}

/** The report as Markdown, ready to commit next to the results it came from. */
export function formatReport(summary: RunSummary, meta: ReportMeta): string {
  const out: string[] = [`# Benchmark run ${meta.runId}`, ""];
  const facts = [
    meta.suite && `Suite: ${meta.suite}.`,
    meta.agentModel && `Claude Code asks for \`${meta.agentModel}\`.`,
    `${summary.tasks.length} task(s)` +
      (meta.repeats && meta.repeats > 1 ? `, ${meta.repeats} attempts each.` : "."),
    "Cost includes the decider. Harness errors are left out of every figure.",
  ].filter(Boolean);
  out.push(facts.join(" "), "");

  out.push("## Results", "");
  out.push(
    table(
      [
        "Setup",
        "Pass rate",
        "Passed",
        "Cost",
        "Cost per task",
        "Decider cost",
        "Routed",
        "Median time",
        "Errors",
      ],
      summary.setups.map((s) => [
        s.setup,
        pctOf(s.passRate),
        `${s.passed}/${s.passed + s.failed}${s.pending ? ` (+${s.pending} pending)` : ""}`,
        usd(s.costUsd),
        usd(s.costPerTaskUsd),
        usd(s.deciderCostUsd),
        pctOf(s.routedShare, 0),
        s.medianWallMs === null ? "n/a" : `${Math.round(s.medianWallMs / 1000)} s`,
        String(s.errors),
      ]),
    ),
    "",
  );

  if (summary.comparisons.length > 0) {
    out.push("## Against the baseline", "");
    out.push(
      `Each setup is compared with the baseline on the attempts graded in both. The launch gate ` +
        `needs lower cost and a pass rate no more than ${MAX_PASS_RATE_DROP_POINTS} points below the baseline.`,
      "",
    );
    out.push(
      table(
        [
          "Setup",
          "Paired attempts",
          "Pass rate (baseline → setup)",
          "Change",
          "Cost (baseline → setup)",
          "Change",
          "Gate",
        ],
        summary.comparisons.map((c) => [
          c.setup,
          String(c.pairs),
          `${pctOf(c.baselinePassRate)} → ${pctOf(c.passRate)}`,
          c.passRateDeltaPoints === null ? "n/a" : `${signed(c.passRateDeltaPoints)} pts`,
          `${usd(c.baselineCostUsd)} → ${usd(c.costUsd)}`,
          c.costChange === null ? "n/a" : `${signed(c.costChange * 100)}%`,
          `${c.gate}: ${c.gateReason}`,
        ]),
      ),
      "",
    );
  }

  out.push("## Tokens", "");
  out.push(
    table(
      ["Setup", "Requests", "Input", "Output", "Cache read", "Cache write", "Unpriced"],
      summary.setups.map((s) => [
        s.setup,
        tokens.format(s.requests),
        tokens.format(s.inputTokens),
        tokens.format(s.outputTokens),
        tokens.format(s.cacheReadTokens),
        tokens.format(s.cacheWriteTokens),
        tokens.format(s.unpricedRequests),
      ]),
    ),
    "",
  );

  const names = summary.setups.map((s) => s.setup);
  out.push("## Per task", "");
  out.push(
    table(
      ["Task", ...names],
      summary.tasks.map((t) => [t.taskId, ...names.map((n) => cellText(t.cells[n]))]),
    ),
    "",
  );
  return out.join("\n");
}
