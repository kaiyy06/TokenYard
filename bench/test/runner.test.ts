import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UsageRecord } from "@tokenyard/gateway";
import { afterEach, describe, expect, it } from "vitest";
import { parseBenchConfig } from "../src/config.js";
import { readResults } from "../src/results.js";
import { type RunnerDeps, runBench } from "../src/runner.js";
import type { Task } from "../src/tasks.js";

const cleanup: string[] = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const config = parseBenchConfig({
  setups: { baseline: { mode: "off" }, jev: { mode: "route" } },
});

const tasks: Task[] = ["t1", "t2"].map((id) => ({
  kind: "local" as const,
  id,
  prompt: `do ${id}`,
  repoDir: "unused",
  check: "true",
}));

const record = (ts: number, over: Partial<UsageRecord> = {}): UsageRecord => ({
  ts,
  provider: "anthropic",
  method: "POST",
  path: "/v1/messages",
  status: 200,
  model: "m",
  requestModel: "m",
  stream: true,
  inputTokens: 100,
  outputTokens: 10,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.5,
  firstByteMs: 1,
  totalMs: 2,
  error: null,
  routing: null,
  ...over,
});

function fakes(options: { failPrepare?: string } = {}) {
  let clock = 1000;
  const order: string[] = [];
  const usage = new Map<string, UsageRecord[]>();
  const stopped: string[] = [];
  const deps: RunnerDeps = {
    now: () => clock,
    startGateway: async (setup, home) => {
      usage.set(home, []);
      return {
        url: `http://gw/${setup.name}`,
        home,
        stop: async () => void stopped.push(setup.name),
      };
    },
    prepare: async (task, dir) => {
      if (task.id === options.failPrepare) throw new Error("clone failed\nmore detail");
      return { dir, base: "base" };
    },
    runAgent: async (task, _workspace, gatewayUrl) => {
      order.push(`${gatewayUrl.split("/").pop()}:${task.id}`);
      const home = [...usage.keys()].find((h) => h.endsWith(gatewayUrl.split("/").pop() as string));
      const routed = gatewayUrl.endsWith("jev");
      usage.get(home as string)?.push(
        record(clock + 1, {
          costUsd: routed ? 0.1 : 0.5,
          ...(routed && {
            routing: {
              action: "route",
              reason: "r",
              tier: "fast",
              effort: "low",
              model: "h",
              decided: true,
              deciderMs: 5,
              deciderCostUsd: 0.001,
              altCostUsd: 0.5,
            },
          }),
        }),
      );
      clock += 60_000;
      return { exitCode: 0, timedOut: false, ms: 60_000, costUsd: 0.4, turns: 3, isError: false };
    },
    collectPatch: async () => "diff",
    grade: async (task) =>
      task.id === "t2" ? { outcome: "failed", note: "check exited with 1" } : { outcome: "passed" },
    readUsage: (home, range) =>
      (usage.get(home) ?? []).filter(
        (r) => r.ts >= (range.since ?? -Infinity) && r.ts < (range.until ?? Infinity),
      ),
  };
  return { deps, order, stopped };
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bench-run-"));
  cleanup.push(dir);
  return dir;
}

describe("runBench", () => {
  it("lets setups take turns per task and records usage, grades and patches", async () => {
    const runDir = await tempDir();
    const { deps, order, stopped } = fakes();
    const results = await runBench(
      { runId: "r1", runDir, config, tasks, settleMs: 0, log: () => {} },
      deps,
    );
    expect(order).toEqual(["baseline:t1", "jev:t1", "baseline:t2", "jev:t2"]);
    expect(stopped.sort()).toEqual(["baseline", "jev"]);
    expect(results.map((r) => `${r.setup}:${r.taskId}:${r.outcome}`)).toEqual([
      "baseline:t1:passed",
      "jev:t1:passed",
      "baseline:t2:failed",
      "jev:t2:failed",
    ]);
    const jev = results[1];
    expect(jev).toMatchObject({
      requests: 1,
      routed: 1,
      deciderCalls: 1,
      agentCostUsd: 0.4,
      agentTurns: 3,
      wallMs: 60_000,
    });
    expect(jev?.modelCostUsd).toBeCloseTo(0.1);
    expect(jev?.deciderCostUsd).toBeCloseTo(0.001);
    expect(results[2]?.note).toBe("check exited with 1");

    expect(await readResults(join(runDir, "results.jsonl"))).toHaveLength(4);
    expect(await readFile(join(runDir, "patches", "jev", "t1-1.diff"), "utf8")).toBe("diff");
    const meta = JSON.parse(await readFile(join(runDir, "run.json"), "utf8"));
    expect(meta).toMatchObject({
      runId: "r1",
      tasks: ["t1", "t2"],
      agent: { model: "claude-opus-5-5" },
    });
  });

  it("resumes: attempts that have a result are skipped", async () => {
    const runDir = await tempDir();
    await runBench(
      { runId: "r1", runDir, config, tasks: tasks.slice(0, 1), settleMs: 0, log: () => {} },
      fakes().deps,
    );
    const second = fakes();
    const results = await runBench(
      { runId: "r1", runDir, config, tasks, settleMs: 0, log: () => {} },
      second.deps,
    );
    expect(second.order).toEqual(["baseline:t2", "jev:t2"]);
    expect(results).toHaveLength(4);

    const third = fakes();
    const lines: string[] = [];
    await runBench(
      { runId: "r1", runDir, config, tasks, settleMs: 0, log: (l) => lines.push(l) },
      third.deps,
    );
    expect(third.order).toEqual([]);
    expect(lines.join("\n")).toContain("nothing to run");
  });

  it("records a harness failure as an error and carries on", async () => {
    const runDir = await tempDir();
    const results = await runBench(
      { runId: "r", runDir, config, tasks, settleMs: 0, log: () => {} },
      fakes({ failPrepare: "t1" }).deps,
    );
    expect(results[0]).toMatchObject({
      outcome: "error",
      note: "clone failed",
      agentExitCode: null,
    });
    expect(results[2]?.outcome).toBe("failed");
    expect(existsSync(join(runDir, "work", "baseline", "t1-1"))).toBe(false);
  });

  it("runs only the setups asked for, and rejects unknown ones", async () => {
    const runDir = await tempDir();
    const { deps, order } = fakes();
    await runBench(
      { runId: "r", runDir, config, tasks, setups: ["jev"], settleMs: 0, log: () => {} },
      deps,
    );
    expect(order).toEqual(["jev:t1", "jev:t2"]);
    await expect(
      runBench({ runId: "r", runDir, config, tasks, setups: ["nope"], log: () => {} }, deps),
    ).rejects.toThrow(/unknown setup\(s\): nope/);
  });
});
