import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

export type TierHint = "fast" | "standard" | "frontier";

/** A task whose files ship with the benchmark and which is graded by hidden tests. */
export interface LocalTask {
  readonly kind: "local";
  readonly id: string;
  readonly prompt: string;
  /** The starting files the agent works on. */
  readonly repoDir: string;
  /** Hidden tests, copied in only after the agent finishes, so it cannot see or edit them. */
  readonly checkDir?: string;
  /** Run in the workspace after the agent finishes; exit code 0 means the task passed. */
  readonly check: string;
  /** The tier a careful person would pick. Not shown to the router; used only in the report. */
  readonly tier?: TierHint;
}

/** A task from a git repository at a commit, graded outside the harness (SWE-bench). */
export interface GitTask {
  readonly kind: "git";
  readonly id: string;
  readonly prompt: string;
  /** Clone URL, or `owner/name` for GitHub. */
  readonly repo: string;
  readonly commit: string;
}

export type Task = LocalTask | GitTask;

const taskFile = z
  .object({
    prompt: z.string().min(1),
    check: z.string().min(1),
    tier: z.enum(["fast", "standard", "frontier"]).optional(),
  })
  .strict();

/** Loads every task in a suite folder: one subfolder per task, each with a task.yaml. */
export async function loadSuite(dir: string): Promise<LocalTask[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const tasks: LocalTask[] = [];
  for (const entry of entries.filter((e) => e.isDirectory()).sort((a, b) => cmp(a.name, b.name))) {
    const taskDir = join(dir, entry.name);
    const file = join(taskDir, "task.yaml");
    if (!existsSync(file)) continue;
    const parsed = taskFile.safeParse(parse(await readFile(file, "utf8")));
    if (!parsed.success) {
      const lines = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
      throw new Error(`${file}: ${lines.join("; ")}`);
    }
    const repoDir = join(taskDir, "repo");
    if (!existsSync(repoDir)) throw new Error(`${taskDir}: missing repo/ folder`);
    const checkDir = join(taskDir, "check");
    tasks.push({
      kind: "local",
      id: entry.name,
      prompt: parsed.data.prompt.trim(),
      repoDir,
      ...(existsSync(checkDir) && { checkDir }),
      check: parsed.data.check,
      ...(parsed.data.tier && { tier: parsed.data.tier }),
    });
  }
  if (tasks.length === 0) throw new Error(`${dir}: no tasks found`);
  return tasks;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Keeps the tasks named in `only` (in suite order), or the first `limit` tasks. */
export function selectTasks<T extends Task>(
  tasks: readonly T[],
  options: { only?: readonly string[]; limit?: number } = {},
): T[] {
  let selected = [...tasks];
  if (options.only && options.only.length > 0) {
    const wanted = new Set(options.only);
    const missing = [...wanted].filter((id) => !tasks.some((t) => t.id === id));
    if (missing.length > 0) throw new Error(`unknown task(s): ${missing.join(", ")}`);
    selected = selected.filter((t) => wanted.has(t.id));
  }
  if (options.limit !== undefined) selected = selected.slice(0, options.limit);
  return selected;
}
