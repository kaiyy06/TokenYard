import { writeFile } from "node:fs/promises";
import type { AgentConfig } from "./config.js";
import { run } from "./proc.js";

export interface AgentRun {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly ms: number;
  /** From the agent's JSON result, when it printed one. */
  readonly costUsd: number | null;
  readonly turns: number | null;
  readonly isError: boolean;
}

/** Reads the result object `claude -p --output-format json` prints last. */
export function parseAgentResult(stdout: string): {
  costUsd: number | null;
  turns: number | null;
  isError: boolean;
} {
  const lines = stdout.split("\n").reverse();
  for (const line of lines) {
    const text = line.trim();
    if (!text.startsWith("{")) continue;
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      if (json.type !== "result") continue;
      return {
        costUsd: typeof json.total_cost_usd === "number" ? json.total_cost_usd : null,
        turns: typeof json.num_turns === "number" ? json.num_turns : null,
        isError: json.is_error === true,
      };
    } catch {}
  }
  return { costUsd: null, turns: null, isError: true };
}

/**
 * Runs Claude Code headless on one task. The prompt goes in on stdin. The gateway is set both
 * in the environment and in a settings file passed with --settings, which outranks the user's
 * own settings, so an earlier `tokenyard init` cannot send the traffic elsewhere.
 */
export async function runClaudeCode(
  agent: AgentConfig,
  options: {
    prompt: string;
    cwd: string;
    gatewayUrl: string;
    settingsFile: string;
    logFile: string;
  },
): Promise<AgentRun> {
  await writeFile(
    options.settingsFile,
    JSON.stringify({ env: { ANTHROPIC_BASE_URL: options.gatewayUrl } }, null, 2),
  );
  const args = [
    "-p",
    "--output-format",
    "json",
    "--model",
    agent.model,
    "--settings",
    options.settingsFile,
    ...agent.args,
  ];
  const outcome = await run(agent.command, args, {
    cwd: options.cwd,
    env: { ...process.env, ANTHROPIC_BASE_URL: options.gatewayUrl },
    input: options.prompt,
    timeoutMs: agent.timeoutMs,
    logFile: options.logFile,
  });
  const result = parseAgentResult(outcome.stdout);
  return {
    exitCode: outcome.code,
    timedOut: outcome.timedOut,
    ms: outcome.ms,
    ...result,
  };
}
