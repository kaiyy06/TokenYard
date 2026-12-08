import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { stringify } from "yaml";
import type { Setup } from "./config.js";
import { killTree, run } from "./proc.js";

export interface RunningGateway {
  readonly url: string;
  /** The data directory; its usage.db holds one record per request. */
  readonly home: string;
  stop(): Promise<void>;
}

/** Asks the OS for a port nothing is using. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Starts `tokenyard start` for one setup, with its own data directory and config.yaml. Rejects
 * if the gateway does not come up, or if a routed setup ends up with routing off (for example
 * because the decider's key is missing), since that run would only measure the baseline again.
 */
export async function startSetupGateway(
  setup: Setup,
  options: { cliPath: string; home: string; logFile: string; startTimeoutMs?: number },
): Promise<RunningGateway> {
  await mkdir(options.home, { recursive: true });
  await writeFile(join(options.home, "config.yaml"), stringify(setup.config));
  if (setup.settings.mode !== "off") {
    // A decider that is down fails open, which would quietly turn this setup into a second
    // baseline. Ask it once before starting, with the same config the gateway will use.
    const probe = await run(
      process.execPath,
      [options.cliPath, "decide", "Rename the variable x to count", "--home", options.home],
      { cwd: options.home, shell: false, timeoutMs: 60_000, logFile: options.logFile },
    );
    if (probe.code !== 0) {
      throw new Error(
        `setup "${setup.name}": the decider did not answer:\n${(probe.stderr || probe.stdout).trim()}`,
      );
    }
  }
  const port = await freePort();

  const child = spawn(
    process.execPath,
    [options.cliPath, "start", "--port", String(port), "--home", options.home],
    { stdio: ["ignore", "pipe", "pipe"], env: process.env },
  );
  const log = createWriteStream(options.logFile, { flags: "a" });
  let output = "";
  const collect = (chunk: Buffer) => {
    output += chunk.toString("utf8");
    log.write(chunk);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);

  const stop = async () => {
    if (child.exitCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      if (process.platform === "win32") killTree(child);
      else child.kill("SIGTERM");
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
      killTree(child);
    }
    log.end();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`gateway for "${setup.name}" did not start:\n${output}`)),
        options.startTimeoutMs ?? 30_000,
      );
      const check = () => {
        if (/listening on/i.test(output)) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stdout.on("data", check);
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`gateway for "${setup.name}" exited with code ${code}:\n${output}`));
      });
    });
    // Notes go to stderr and the banner to stdout; give the other pipe a moment to catch up.
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (setup.settings.mode !== "off" && /routing is off/i.test(output)) {
      throw new Error(`setup "${setup.name}" asks for routing but the gateway said:\n${output}`);
    }
  } catch (error) {
    await stop();
    throw error;
  }

  return { url: `http://127.0.0.1:${port}`, home: options.home, stop };
}
