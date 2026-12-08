import { readFile } from "node:fs/promises";
import { parseRoutingSettings, type RoutingSettings } from "@tokenyard/gateway";
import { parse } from "yaml";
import { z } from "zod";

/** The setup every other setup is compared with. */
export const BASELINE = "baseline";

const schema = z
  .object({
    agent: z
      .object({
        /** The Claude Code executable. */
        command: z.string().min(1).default("claude"),
        /** The model the agent asks for. Routing can only move away from a model in the tier map. */
        model: z.string().min(1).default("claude-opus-5-5"),
        /** Extra arguments. Headless runs cannot answer permission prompts, so skip them. */
        args: z.array(z.string()).default(["--dangerously-skip-permissions"]),
        timeout_minutes: z.number().positive().default(30),
      })
      .strict()
      .prefault({}),
    /** How many times each task runs in each setup. */
    repeats: z.number().int().positive().default(1),
    /** Each setup is a TokenYard config.yaml, written as it would be in the file. */
    setups: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/), z.record(z.string(), z.unknown())),
  })
  .strict();

export interface AgentConfig {
  readonly command: string;
  readonly model: string;
  readonly args: readonly string[];
  readonly timeoutMs: number;
}

export interface Setup {
  readonly name: string;
  /** The config.yaml contents for this setup's gateway. */
  readonly config: Readonly<Record<string, unknown>>;
  readonly settings: RoutingSettings;
}

export interface BenchConfig {
  readonly agent: AgentConfig;
  readonly repeats: number;
  /** The baseline first, then the others in the order they were written. */
  readonly setups: readonly Setup[];
}

/** Validates a parsed bench config. Throws one readable error listing every problem. */
export function parseBenchConfig(input: unknown): BenchConfig {
  const parsed = schema.safeParse(input ?? {});
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`invalid bench config:\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  if (!(BASELINE in c.setups)) {
    throw new Error(`invalid bench config: a setup named "${BASELINE}" is required`);
  }

  const setups = Object.entries(c.setups).map(([name, config]): Setup => {
    let settings: RoutingSettings;
    try {
      settings = parseRoutingSettings(config);
    } catch (error) {
      throw new Error(`setup "${name}": ${error instanceof Error ? error.message : String(error)}`);
    }
    return { name, config, settings };
  });
  const baseline = setups.find((s) => s.name === BASELINE) as Setup;
  if (baseline.settings.mode !== "off") {
    throw new Error(`setup "${BASELINE}" must have mode: off, so it measures the agent unchanged`);
  }
  return {
    agent: {
      command: c.agent.command,
      model: c.agent.model,
      args: c.agent.args,
      timeoutMs: Math.round(c.agent.timeout_minutes * 60_000),
    },
    repeats: c.repeats,
    setups: [baseline, ...setups.filter((s) => s !== baseline)],
  };
}

export async function loadBenchConfig(file: string): Promise<BenchConfig> {
  const text = await readFile(file, "utf8");
  try {
    return parseBenchConfig(parse(text));
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
