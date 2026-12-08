import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";

export interface RunOptions {
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
  /** Written to the process's stdin, which is then closed. */
  readonly input?: string;
  readonly timeoutMs?: number;
  /** stdout and stderr are also appended here. */
  readonly logFile?: string;
  /**
   * True runs `command` as one shell line, for check commands. False never uses a shell.
   * Unset uses the shell only on Windows, where npm installs CLIs as `.cmd` shims.
   */
  readonly shell?: boolean;
}

export interface RunOutcome {
  /** Null when the process was killed. */
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly ms: number;
}

/** Kills a process and everything it started. On Windows a plain kill leaves children running. */
export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

/** Quotes an argument for cmd.exe, which runs `.cmd` shims such as npm-installed CLIs. */
function quoteForCmd(arg: string): string {
  return /^[\w\-.:/\\=@]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
}

/** Runs a program to completion and collects its output. Never rejects for a non-zero exit. */
export function run(
  command: string,
  args: readonly string[],
  options: RunOptions,
): Promise<RunOutcome> {
  const started = performance.now();
  const viaShell = options.shell ?? process.platform === "win32";
  const line = options.shell === true ? command : [command, ...args].map(quoteForCmd).join(" ");
  // Outside Windows the child leads its own process group, so a timeout can kill all of it.
  const detached = process.platform !== "win32";
  const child = viaShell
    ? spawn(line, [], { cwd: options.cwd, env: options.env, shell: true, detached })
    : spawn(command, [...args], { cwd: options.cwd, env: options.env, detached });

  const log = options.logFile ? createWriteStream(options.logFile, { flags: "a" }) : undefined;
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
    log?.write(chunk);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
    log?.write(chunk);
  });
  child.stdin?.on("error", () => {});
  child.stdin?.end(options.input ?? "");

  let timedOut = false;
  const timer =
    options.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          killTree(child);
        }, options.timeoutMs);

  return new Promise((resolve) => {
    const finish = (code: number | null, error?: Error) => {
      if (timer) clearTimeout(timer);
      if (error) stderr += `${error.message}\n`;
      log?.end();
      resolve({ code, stdout, stderr, timedOut, ms: performance.now() - started });
    };
    child.once("error", (error) => finish(null, error));
    child.once("close", (code) => finish(timedOut ? null : code));
  });
}
