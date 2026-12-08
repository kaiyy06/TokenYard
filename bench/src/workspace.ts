import { existsSync } from "node:fs";
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { run } from "./proc.js";
import type { GitTask, LocalTask, Task } from "./tasks.js";

export interface Workspace {
  readonly dir: string;
  /** The commit the agent started from; its patch is everything after this. */
  readonly base: string;
}

/** Where hidden tests are copied after the agent finishes. */
export const CHECK_DIR = ".tokenyard-check";

/** The grader's verdict for one attempt. */
export interface Grade {
  readonly outcome: "passed" | "failed" | "pending";
  readonly note?: string;
}

// Fixed identity so commits work on machines and CI runners with no git config.
const IDENTITY = ["-c", "user.name=tokenyard-bench", "-c", "user.email=bench@localhost"];

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const outcome = await run("git", [...IDENTITY, ...args], { cwd, timeoutMs: 10 * 60_000 });
  if (outcome.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${outcome.stderr.trim()}`);
  }
  return outcome.stdout;
}

/** `owner/name` becomes a GitHub URL; anything else is used as given. */
export function cloneUrl(repo: string): string {
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}.git` : repo;
}

async function prepareLocal(task: LocalTask, dir: string): Promise<Workspace> {
  await cp(task.repoDir, dir, { recursive: true });
  await git(dir, ["init", "-q"]);
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-q", "--no-verify", "-m", "task start"]);
  return { dir, base: (await git(dir, ["rev-parse", "HEAD"])).trim() };
}

/** Clones from a local mirror, made once per repository, so repeated tasks do not re-download. */
async function prepareGit(task: GitTask, dir: string, cacheDir: string): Promise<Workspace> {
  const mirror = join(cacheDir, `${task.repo.replace(/[^\w.-]+/g, "__")}.git`);
  if (!existsSync(mirror)) {
    await mkdir(cacheDir, { recursive: true });
    await git(cacheDir, ["clone", "-q", "--mirror", cloneUrl(task.repo), mirror]);
  }
  await git(cacheDir, ["clone", "-q", "--no-checkout", mirror, dir]);
  await git(dir, ["checkout", "-q", "--detach", task.commit]);
  return { dir, base: task.commit };
}

/** Makes a fresh copy of the task's starting point in `dir`, which must not exist yet. */
export async function prepareWorkspace(
  task: Task,
  dir: string,
  cacheDir: string,
): Promise<Workspace> {
  await rm(dir, { recursive: true, force: true });
  return task.kind === "local" ? prepareLocal(task, dir) : prepareGit(task, dir, cacheDir);
}

/** Everything the agent changed, including new files, as one diff against the start. */
export async function collectPatch(workspace: Workspace): Promise<string> {
  await git(workspace.dir, ["add", "-A"]);
  return git(workspace.dir, ["diff", "--cached", "--binary", workspace.base]);
}

/** Copies in the hidden tests and runs the check command. Git tasks are graded elsewhere. */
export async function gradeWorkspace(
  task: Task,
  workspace: Workspace,
  logFile: string,
): Promise<Grade> {
  if (task.kind === "git") return { outcome: "pending", note: "graded by SWE-bench" };
  const target = join(workspace.dir, CHECK_DIR);
  await rm(target, { recursive: true, force: true });
  if (task.checkDir) await cp(task.checkDir, target, { recursive: true });
  const outcome = await run(task.check, [], {
    cwd: workspace.dir,
    shell: true,
    timeoutMs: 10 * 60_000,
    logFile,
  });
  if (outcome.code === 0) return { outcome: "passed" };
  return {
    outcome: "failed",
    note: outcome.timedOut ? "check timed out" : `check exited with ${outcome.code}`,
  };
}
