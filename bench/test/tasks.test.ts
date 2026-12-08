import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadSuite, selectTasks } from "../src/tasks.js";

const smoke = fileURLToPath(new URL("../suites/smoke", import.meta.url));

describe("loadSuite", () => {
  it("loads every smoke task with its files, check and tier", async () => {
    const tasks = await loadSuite(smoke);
    expect(tasks.map((t) => t.id)).toEqual([
      "add-cli-flag",
      "csv-parser",
      "fix-pagination",
      "lru-cache",
      "rename-symbol",
      "slugify",
    ]);
    for (const task of tasks) {
      expect(task.prompt.length).toBeGreaterThan(20);
      expect(task.check).toContain(".tokenyard-check");
      expect(task.checkDir).toBeDefined();
      expect(task.tier).toMatch(/^(fast|standard|frontier)$/);
    }
  });
});

describe("selectTasks", () => {
  const tasks = ["a", "b", "c"].map((id) => ({
    kind: "git" as const,
    id,
    prompt: "p",
    repo: "r",
    commit: "c",
  }));

  it("keeps named tasks in suite order, or the first n", () => {
    expect(selectTasks(tasks, { only: ["c", "a"] }).map((t) => t.id)).toEqual(["a", "c"]);
    expect(selectTasks(tasks, { limit: 2 }).map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("rejects unknown ids", () => {
    expect(() => selectTasks(tasks, { only: ["x"] })).toThrow(/unknown task\(s\): x/);
  });
});
