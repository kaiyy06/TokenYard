import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyGrades,
  buildPredictions,
  parseIdList,
  parseInstances,
  predictionName,
  sampleIds,
  toTasks,
} from "../src/swebench.js";
import { result } from "./helpers.js";

const instance = (id: string) => ({
  instance_id: id,
  repo: "astropy/astropy",
  base_commit: "abc123",
  problem_statement: `Issue ${id}`,
  extra_field: "ignored",
});

const cleanup: string[] = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("instances", () => {
  it("reads JSONL and JSON arrays, keeping only what the harness needs", () => {
    const jsonl = `${JSON.stringify(instance("a-1"))}\n\n${JSON.stringify(instance("a-2"))}\n`;
    expect(parseInstances(jsonl).map((i) => i.instance_id)).toEqual(["a-1", "a-2"]);
    expect(parseInstances(JSON.stringify([instance("a-3")]))[0]).toEqual({
      instance_id: "a-3",
      repo: "astropy/astropy",
      base_commit: "abc123",
      problem_statement: "Issue a-3",
    });
    expect(() => parseInstances(JSON.stringify({ instance_id: "x" }))).toThrow(/missing repo/);
  });

  it("turns instances into git tasks with the issue in the prompt", () => {
    const [task] = toTasks(parseInstances(JSON.stringify(instance("a-1"))));
    expect(task).toMatchObject({
      kind: "git",
      id: "a-1",
      repo: "astropy/astropy",
      commit: "abc123",
    });
    expect(task?.prompt).toContain("<issue>\nIssue a-1\n</issue>");
    expect(task?.prompt).toContain("Do not add or change tests");
  });
});

describe("sampleIds", () => {
  const all = Array.from({ length: 500 }, (_, i) =>
    instance(`repo__x-${String(i).padStart(4, "0")}`),
  );

  it("is the same for the same seed whatever the input order, and sorted", () => {
    const a = sampleIds(all, 50, 7);
    const b = sampleIds([...all].reverse(), 50, 7);
    expect(a).toEqual(b);
    expect(a).toHaveLength(50);
    expect(new Set(a).size).toBe(50);
    expect([...a].sort()).toEqual(a);
    expect(sampleIds(all, 50, 8)).not.toEqual(a);
  });

  it("reads id lists with comments", () => {
    expect(parseIdList("# header\na-1\n\n a-2  # why\n")).toEqual(["a-1", "a-2"]);
  });
});

describe("predictions and grades", () => {
  it("writes one prediction per attempt from the saved patches", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bench-"));
    cleanup.push(dir);
    await mkdir(join(dir, "patches", "jev"), { recursive: true });
    await writeFile(join(dir, "patches", "jev", "a-1-1.diff"), "diff --git a/x b/x\n");
    const rows = [
      result({ setup: "jev", taskId: "a-1", outcome: "pending" }),
      result({ setup: "jev", taskId: "a-2", outcome: "pending" }),
      result({ setup: "jev", taskId: "a-3", outcome: "error" }),
      result({ setup: "baseline", taskId: "a-1", outcome: "pending" }),
    ];
    const lines = (await buildPredictions(dir, rows, "jev", 1))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toEqual([
      {
        instance_id: "a-1",
        model_name_or_path: "tokenyard-jev",
        model_patch: "diff --git a/x b/x\n",
      },
      { instance_id: "a-2", model_name_or_path: "tokenyard-jev", model_patch: "" },
    ]);
    expect(predictionName("jev", 2)).toBe("tokenyard-jev-2");
  });

  it("grades pending attempts from a SWE-bench report", () => {
    const rows = [
      result({ setup: "jev", taskId: "a-1", outcome: "pending", note: "graded by SWE-bench" }),
      result({ setup: "jev", taskId: "a-2", outcome: "pending" }),
      result({ setup: "jev", taskId: "a-3", outcome: "pending" }),
      result({ setup: "jev", taskId: "a-4", outcome: "pending" }),
      result({ setup: "baseline", taskId: "a-1", outcome: "pending" }),
    ];
    const report = {
      resolved_ids: ["a-1"],
      unresolved_ids: ["a-2"],
      error_ids: ["a-3"],
      incomplete_ids: ["a-4"],
    };
    const { results, graded } = applyGrades(rows, report, "jev", 1);
    expect(graded).toBe(3);
    expect(results.map((r) => `${r.setup}:${r.taskId}:${r.outcome}`)).toEqual([
      "jev:a-1:passed",
      "jev:a-2:failed",
      "jev:a-3:failed",
      "jev:a-4:pending",
      "baseline:a-1:pending",
    ]);
    expect(results[0]?.note).toBeUndefined();
    expect(() => applyGrades(rows, {}, "jev", 1)).toThrow(/not a SWE-bench report/);
  });
});
