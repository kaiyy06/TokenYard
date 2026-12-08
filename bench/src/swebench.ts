import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TaskResult } from "./results.js";
import type { GitTask } from "./tasks.js";

/** The fields of a SWE-bench (Verified) instance the harness uses. */
export interface SwebenchInstance {
  readonly instance_id: string;
  readonly repo: string;
  readonly base_commit: string;
  readonly problem_statement: string;
}

/** Reads instances from JSONL (one per line) or a JSON array. */
export function parseInstances(text: string): SwebenchInstance[] {
  const trimmed = text.trim();
  const rows: unknown[] = trimmed.startsWith("[")
    ? (JSON.parse(trimmed) as unknown[])
    : trimmed
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as unknown);
  return rows.map((row, i) => {
    const r = row as Partial<SwebenchInstance>;
    for (const key of ["instance_id", "repo", "base_commit", "problem_statement"] as const) {
      if (typeof r[key] !== "string" || r[key] === "") {
        throw new Error(`instance ${i + 1}: missing ${key}`);
      }
    }
    return {
      instance_id: r.instance_id as string,
      repo: r.repo as string,
      base_commit: r.base_commit as string,
      problem_statement: r.problem_statement as string,
    };
  });
}

export async function loadInstances(file: string): Promise<SwebenchInstance[]> {
  return parseInstances(await readFile(file, "utf8"));
}

/** What the agent is told. The issue text is the only task-specific part. */
export function swebenchPrompt(instance: SwebenchInstance): string {
  return (
    `You are working in a checkout of the ${instance.repo} repository. Resolve the GitHub ` +
    `issue below by changing the source code. Do not add or change tests; the project's own ` +
    `tests are run separately afterwards.\n\n<issue>\n${instance.problem_statement.trim()}\n</issue>\n`
  );
}

export function toTasks(instances: readonly SwebenchInstance[]): GitTask[] {
  return instances.map((i) => ({
    kind: "git",
    id: i.instance_id,
    prompt: swebenchPrompt(i),
    repo: i.repo,
    commit: i.base_commit,
  }));
}

/** A small seeded random number generator, so a sample can be drawn again exactly. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Picks `n` instance ids. The same dataset, `n` and seed always give the same ids, in sorted
 * order, whatever order the dataset file lists them in.
 */
export function sampleIds(
  instances: readonly SwebenchInstance[],
  n: number,
  seed: number,
): string[] {
  const ids = instances.map((i) => i.instance_id).sort();
  const random = mulberry32(seed);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
  }
  return ids.slice(0, n).sort();
}

/** Reads an ids file: one id per line; blank lines and `#` comments are ignored. */
export function parseIdList(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim())
    .filter(Boolean);
}

/** The model name SWE-bench files the predictions of one setup and attempt under. */
export function predictionName(setup: string, attempt: number): string {
  return attempt === 1 ? `tokenyard-${setup}` : `tokenyard-${setup}-${attempt}`;
}

/** One SWE-bench prediction line per attempt of the setup, from the saved patches. */
export async function buildPredictions(
  runDir: string,
  results: readonly TaskResult[],
  setup: string,
  attempt: number,
): Promise<string> {
  const lines: string[] = [];
  for (const r of results) {
    if (r.setup !== setup || r.attempt !== attempt || r.outcome === "error") continue;
    const file = join(
      runDir,
      "patches",
      setup,
      `${r.taskId.replace(/[^\w.-]+/g, "_")}-${attempt}.diff`,
    );
    let patch = "";
    try {
      patch = await readFile(file, "utf8");
    } catch {}
    lines.push(
      JSON.stringify({
        instance_id: r.taskId,
        model_name_or_path: predictionName(setup, attempt),
        model_patch: patch,
      }),
    );
  }
  return lines.map((l) => `${l}\n`).join("");
}

/**
 * Applies a SWE-bench evaluation report to the pending attempts of one setup and attempt.
 * Resolved instances pass. Unresolved, errored and empty patches fail, as in SWE-bench's own
 * score. Instances the report did not evaluate (`incomplete_ids`) stay pending.
 * Returns the updated results and how many attempts were graded.
 */
export function applyGrades(
  results: readonly TaskResult[],
  report: unknown,
  setup: string,
  attempt: number,
): { results: TaskResult[]; graded: number } {
  const r = report as Record<string, unknown>;
  const list = (key: string) =>
    new Set(
      Array.isArray(r[key]) ? (r[key] as unknown[]).filter((x) => typeof x === "string") : [],
    );
  const resolved = list("resolved_ids");
  if (!Array.isArray(r.resolved_ids)) throw new Error("not a SWE-bench report: no resolved_ids");
  const known = new Set([
    ...resolved,
    ...list("unresolved_ids"),
    ...list("error_ids"),
    ...list("empty_patch_ids"),
  ]);
  let graded = 0;
  const updated = results.map((row) => {
    if (row.setup !== setup || row.attempt !== attempt || row.outcome !== "pending") return row;
    if (!known.has(row.taskId)) return row;
    graded++;
    const passed = resolved.has(row.taskId);
    const { note: _note, ...rest } = row;
    return passed
      ? { ...rest, outcome: "passed" as const }
      : { ...rest, outcome: "failed" as const, note: "not resolved by SWE-bench" };
  });
  return { results: updated, graded };
}
