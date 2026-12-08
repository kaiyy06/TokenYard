import { normalizeModelId } from "../pricing.js";
import type { ApiKind } from "./request.js";
import { inspectRequest } from "./request.js";
import type { Effort, Target } from "./types.js";

/** The effort word each API uses for a level. */
const WIRE_EFFORT: Record<ApiKind, Record<Effort, string>> = {
  "anthropic-messages": { none: "low", low: "low", medium: "medium", high: "high" },
  "openai-responses": { none: "minimal", low: "low", medium: "medium", high: "high" },
  "openai-chat": { none: "minimal", low: "low", medium: "medium", high: "high" },
};

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * True for Claude models older than 4.6 (Haiku 4.5, Sonnet 4.5, the 3.x line). They reject
 * adaptive thinking, and most of them reject `output_config.effort`, both of which current
 * agents send on every turn.
 */
export function predatesAdaptiveThinking(model: string): boolean {
  const id = normalizeModelId(model);
  if (/^claude-3(?:-|$)/.test(id)) return true;
  const match = /^claude-[a-z]+-(\d+)(?:-(\d+))?$/.exec(id);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2] ?? 0);
  return major < 4 || (major === 4 && minor < 6);
}

/**
 * Returns the request body with the routed model, and the effort where the agent already set
 * one. Everything else is left exactly as sent. Returns undefined when the body cannot be
 * safely rewritten, in which case the original bytes should be forwarded. That includes a
 * request the routed model would refuse, such as adaptive thinking sent to Haiku 4.5.
 */
export function rewriteRequest(
  path: string,
  body: Buffer,
  model: string,
  target: Target,
): Buffer | undefined {
  let json: unknown;
  try {
    json = JSON.parse(body.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!isObj(json)) return undefined;
  const shape = inspectRequest(path, json);
  if (!shape) return undefined;

  if (shape.api === "anthropic-messages" && predatesAdaptiveThinking(model)) {
    const thinking = json.thinking;
    const config = json.output_config;
    const adaptive = isObj(thinking) && thinking.type === "adaptive";
    const effortSet = isObj(config) && config.effort !== undefined;
    if (adaptive || effortSet) return undefined;
  }

  json.model = model;
  const effort = WIRE_EFFORT[shape.api][target.effort];
  if (shape.api === "anthropic-messages") {
    const config = json.output_config;
    if (isObj(config) && typeof config.effort === "string") config.effort = effort;
  } else if (shape.api === "openai-responses") {
    const reasoning = json.reasoning;
    if (isObj(reasoning) && typeof reasoning.effort === "string") reasoning.effort = effort;
  } else if (typeof json.reasoning_effort === "string") {
    json.reasoning_effort = effort;
  }
  return Buffer.from(JSON.stringify(json));
}
