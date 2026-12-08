import { describe, expect, it } from "vitest";
import { formatReport, summarizeRun } from "../src/report.js";
import { result } from "./helpers.js";

const run = [
  result({ setup: "baseline", taskId: "a", modelCostUsd: 1.0, wallMs: 10_000 }),
  result({ setup: "baseline", taskId: "b", modelCostUsd: 2.0, wallMs: 30_000 }),
  result({ setup: "baseline", taskId: "c", modelCostUsd: 1.0, outcome: "failed" }),
  result({
    setup: "jev",
    taskId: "a",
    modelCostUsd: 0.3,
    deciderCostUsd: 0.01,
    requests: 4,
    routed: 3,
  }),
  result({
    setup: "jev",
    taskId: "b",
    modelCostUsd: 1.2,
    deciderCostUsd: 0.01,
    requests: 4,
    routed: 1,
  }),
  result({ setup: "jev", taskId: "c", modelCostUsd: 0, outcome: "error", note: "gateway died" }),
];

describe("summarizeRun", () => {
  it("totals each setup and leaves harness errors out", () => {
    const { setups } = summarizeRun(run);
    expect(setups.map((s) => s.setup)).toEqual(["baseline", "jev"]);
    const [base, jev] = setups;
    expect(base).toMatchObject({
      passed: 2,
      failed: 1,
      errors: 0,
      costUsd: 4,
      medianWallMs: 10_000,
    });
    expect(base?.passRate).toBeCloseTo(2 / 3);
    expect(jev).toMatchObject({ passed: 2, failed: 0, errors: 1, requests: 8, routedShare: 0.5 });
    expect(jev?.costUsd).toBeCloseTo(1.52);
    expect(jev?.deciderCostUsd).toBeCloseTo(0.02);
  });

  it("compares only attempts graded in both, and applies the gate", () => {
    const [jev] = summarizeRun(run).comparisons;
    expect(jev).toMatchObject({
      setup: "jev",
      pairs: 2,
      baselinePassRate: 1,
      passRate: 1,
      gate: "pass",
    });
    expect(jev?.baselineCostUsd).toBeCloseTo(3);
    expect(jev?.costChange).toBeCloseTo((1.52 - 3) / 3);
    expect(jev?.passRateDeltaPoints).toBe(0);
  });

  it("fails the gate when the pass rate drops more than 2 points or cost does not fall", () => {
    const worse = [
      ...run.filter((r) => r.setup === "baseline"),
      result({ setup: "cheap", taskId: "a", modelCostUsd: 0.1 }),
      result({ setup: "cheap", taskId: "b", modelCostUsd: 0.1, outcome: "failed" }),
      result({ setup: "cheap", taskId: "c", modelCostUsd: 0.1, outcome: "failed" }),
      result({ setup: "pricey", taskId: "a", modelCostUsd: 5 }),
      result({ setup: "pricey", taskId: "b", modelCostUsd: 5 }),
      result({ setup: "pricey", taskId: "c", modelCostUsd: 5, outcome: "failed" }),
    ];
    const [cheap, pricey] = summarizeRun(worse).comparisons;
    expect(cheap?.gate).toBe("fail");
    expect(cheap?.gateReason).toMatch(/pass rate fell 33\.3 points/);
    expect(pricey?.gate).toBe("fail");
    expect(pricey?.gateReason).toBe("cost did not go down");
  });

  it("holds the gate while grades are pending", () => {
    const pending = [
      result({ setup: "baseline", taskId: "a", outcome: "pending", modelCostUsd: 1 }),
      result({ setup: "jev", taskId: "a", outcome: "pending", modelCostUsd: 0.5 }),
    ];
    const [jev] = summarizeRun(pending).comparisons;
    expect(jev).toMatchObject({ gate: "pending", pairs: 0 });
  });

  it("builds a cell per task and setup", () => {
    const { tasks } = summarizeRun(run);
    expect(tasks.find((t) => t.taskId === "c")?.cells.jev).toEqual({
      passed: 0,
      graded: 0,
      pending: 0,
      errors: 1,
      meanCostUsd: null,
    });
  });
});

describe("formatReport", () => {
  it("renders the results, the comparison and a row per task", () => {
    const text = formatReport(summarizeRun(run), {
      runId: "2026-12-08-smoke",
      agentModel: "claude-opus-5-5",
      suite: "smoke",
    });
    expect(text).toContain("# Benchmark run 2026-12-08-smoke");
    expect(text).toContain("Claude Code asks for `claude-opus-5-5`");
    expect(text).toMatch(/\| baseline \| 66\.7% \| 2\/3 \| \$4\.0000 \|/);
    expect(text).toMatch(
      /\| jev \| 2 \| 100\.0% → 100\.0% \| \+0\.0 pts \| \$3\.0000 → \$1\.5200 \| -49\.3% \| pass: /,
    );
    expect(text).toMatch(/\| c \| fail \$1\.0000 \| 1 error \|/);
  });
});
