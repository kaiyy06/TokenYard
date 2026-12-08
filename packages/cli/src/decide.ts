import { parseArgs } from "node:util";
import { type ProviderName, providers } from "@tokenyard/decider";
import { buildState, effortFromScore, QUESTIONS } from "@tokenyard/gateway";

import { homeDir, type Io } from "./commands.js";
import { defaultMakeDecider, type MakeDecider } from "./routing.js";
import { loadSettings } from "./settings.js";

/** Things `decide` reaches out for, replaceable in tests. */
export interface DecideDeps {
  makeDecider?: MakeDecider;
  env?: Readonly<Record<string, string | undefined>>;
}

const PROVIDER_NAMES = Object.keys(providers) as ProviderName[];

function isProvider(value: string): value is ProviderName {
  return (PROVIDER_NAMES as string[]).includes(value);
}

const pct = (p: number | undefined) => `${Math.round((p ?? 0) * 100)}%`.padStart(4);

/**
 * Asks the decider the same questions the router asks about a user turn, and prints the
 * answers. Useful for checking a decider setup and for seeing how it judges a message.
 * Returns the exit code.
 */
export async function decide(
  argv: readonly string[],
  io: Io,
  deps: DecideDeps = {},
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: {
      goal: { type: "string" },
      turn: { type: "string" },
      tools: { type: "string" },
      provider: { type: "string" },
      model: { type: "string" },
      "base-url": { type: "string" },
      "timeout-ms": { type: "string" },
      json: { type: "boolean", default: false },
      home: { type: "string" },
    },
    allowPositionals: true,
    strict: true,
  });
  const message = positionals.join(" ").trim();
  if (!message)
    throw new Error('give a message to judge, e.g. tokenyard decide "rename foo to bar"');
  if (values.provider !== undefined && !isProvider(values.provider)) {
    throw new Error(`unknown provider "${values.provider}" (use ${PROVIDER_NAMES.join(", ")})`);
  }
  const turn = values.turn === undefined ? 1 : Number(values.turn);
  if (!Number.isInteger(turn) || turn < 1) throw new Error(`invalid --turn "${values.turn}"`);

  const settings = await loadSettings(homeDir(values.home));
  const provider = values.provider ?? settings.decider.provider;
  const preset = providers[provider];
  // A provider named on the command line brings its own defaults instead of the file's.
  const fromFile = values.provider === undefined;
  const timeoutMs =
    values["timeout-ms"] === undefined ? settings.decider.timeoutMs : Number(values["timeout-ms"]);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error(`invalid --timeout-ms "${values["timeout-ms"]}"`);
  }

  const keyName = (fromFile ? settings.decider.apiKeyEnv : undefined) ?? preset.apiKeyEnv;
  const env = deps.env ?? process.env;
  const apiKey = keyName ? env[keyName] : undefined;
  if (keyName && !apiKey) {
    io.err(`${keyName} is not set; the ${provider} decider needs it\n`);
    return 1;
  }

  const decider = (deps.makeDecider ?? defaultMakeDecider)({
    baseURL:
      values["base-url"] ?? (fromFile ? settings.decider.baseUrl : undefined) ?? preset.baseURL,
    model: values.model ?? (fromFile ? settings.decider.model : undefined) ?? preset.defaultModel,
    ...(apiKey !== undefined && { apiKey }),
    timeoutMs,
  });

  const tools = (values.tools ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const state = buildState(
    {
      api: "anthropic-messages",
      model: "",
      systemText: "",
      firstUserText: values.goal ?? message,
      lastUserText: message,
      newUserTurn: true,
      userTurns: turn,
      recentTools: tools,
      toolErrors: 0,
      sizeChars: message.length,
    },
    { key: "decide", contextTokens: 0, turns: turn - 1, lastSeen: 0 },
    { maxChars: settings.decider.maxChars, includeToolNames: true },
  );

  const result = await decider.decide({ state, questions: QUESTIONS }, { timeoutMs });
  if (!result.ok) {
    if (values.json) io.out(`${JSON.stringify({ ok: false, error: result.error }, null, 2)}\n`);
    else {
      io.err(
        `decider ${decider.model} failed after ${Math.round(result.error.latencyMs)} ms: ` +
          `${result.error.message}\n`,
      );
    }
    return 1;
  }

  const { answers, usage, model, latencyMs } = result.decision;
  const effort = effortFromScore(answers.effort.score);
  if (values.json) {
    io.out(`${JSON.stringify({ ok: true, state, effort, ...result.decision }, null, 2)}\n`);
    return 0;
  }

  const tiers = settings.tiers.anthropic;
  const lines = [
    `decider ${model} answered in ${Math.round(latencyMs)} ms` +
      (usage.costUsd !== undefined ? ` for $${usage.costUsd.toFixed(6)}` : ""),
    "",
    `tier          ${answers.tier.choice} (confidence ${pct(answers.tier.confidence).trim()})`,
    ...Object.keys(QUESTIONS.tier.criteria).map((tier) => {
      const p = (answers.tier.probabilities as Record<string, number>)[tier];
      const mapped = tiers[tier as keyof typeof tiers];
      return `  ${tier.padEnd(10)}${pct(p)}  ${mapped}`;
    }),
    `effort        ${effort} (score ${answers.effort.score.toFixed(2)} of 3, ` +
      `confidence ${pct(answers.effort.confidence).trim()})`,
    `new task      ${pct(answers.task_changed.noul).trim()}`,
  ];
  io.out(`${lines.join("\n")}\n`);
  return 0;
}
