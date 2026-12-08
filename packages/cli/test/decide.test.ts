import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DecideRequest, DecideResult, Decider, Questions } from "@tokenyard/decider";
import { afterEach, describe, expect, it } from "vitest";
import type { Io } from "../src/commands.js";
import { decide } from "../src/decide.js";
import type { MakeDecider } from "../src/routing.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((fn) => fn()));
});

async function tempHome(config?: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "tokenyard-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  if (config !== undefined) await writeFile(join(dir, "config.yaml"), config);
  return dir;
}

function capture() {
  let out = "";
  let err = "";
  const io: Io = {
    out: (t) => {
      out += t;
    },
    err: (t) => {
      err += t;
    },
  };
  return { io, out: () => out, err: () => err };
}

const ANSWER = {
  ok: true,
  decision: {
    model: "typesafe/jev-1.13",
    latencyMs: 41.7,
    usage: { inputTokens: 300, outputTokens: 0, costUsd: 0.0000126 },
    answers: {
      tier: {
        type: "choice",
        choice: "fast",
        confidence: 0.82,
        probabilities: { fast: 0.88, standard: 0.1, frontier: 0.02 },
      },
      effort: { type: "score", score: 0.9, confidence: 0.7, probabilities: {} },
      task_changed: { type: "noul", noul: 0.12 },
    },
  },
};

function fake(result: unknown = ANSWER) {
  const calls: { options: Parameters<MakeDecider>[0]; request: DecideRequest }[] = [];
  const makeDecider: MakeDecider = (options) =>
    ({
      model: options.model,
      decide: async (request: DecideRequest) => {
        calls.push({ options, request });
        return result as DecideResult<Questions>;
      },
    }) as unknown as Decider;
  return { makeDecider, calls };
}

describe("decide", () => {
  it("prints the tier, effort and new-task answers with the model each tier maps to", async () => {
    const home = await tempHome();
    const { makeDecider, calls } = fake();
    const c = capture();
    const code = await decide(["rename", "foo", "to", "bar", "--home", home], c.io, {
      makeDecider,
      env: { OPENROUTER_API_KEY: "k" },
    });
    expect(code).toBe(0);
    expect(c.out()).toContain("decider typesafe/jev-1.13 answered in 42 ms for $0.000013");
    expect(c.out()).toMatch(/tier\s+fast \(confidence 82%\)/);
    expect(c.out()).toMatch(/fast\s+88%\s+claude-haiku-5-5/);
    expect(c.out()).toMatch(/effort\s+low \(score 0\.90 of 3/);
    expect(c.out()).toMatch(/new task\s+12%/);

    const [call] = calls;
    expect(call?.options).toMatchObject({
      baseURL: "https://openrouter.ai/api/v1",
      model: "typesafe/jev-1.13",
      apiKey: "k",
      timeoutMs: 1500,
    });
    expect(call?.request.state).toMatchObject({
      task_goal: "rename foo to bar",
      latest_message: "rename foo to bar",
      turn_count: 1,
    });
  });

  it("uses the decider from config.yaml, and command-line options win", async () => {
    const home = await tempHome(
      "decider:\n  provider: kev-local\n  model: kev-4b\n  timeout_ms: 1500\n",
    );
    const fromFile = fake();
    await decide(["x", "--home", home], capture().io, {
      makeDecider: fromFile.makeDecider,
      env: {},
    });
    expect(fromFile.calls[0]?.options).toMatchObject({
      baseURL: "http://127.0.0.1:8009/v1",
      model: "kev-4b",
      timeoutMs: 1500,
    });
    expect(fromFile.calls[0]?.options.apiKey).toBeUndefined();

    const overridden = fake();
    await decide(
      ["x", "--home", home, "--base-url", "http://gpu:9000/v1", "--timeout-ms", "300"],
      capture().io,
      { makeDecider: overridden.makeDecider, env: {} },
    );
    expect(overridden.calls[0]?.options).toMatchObject({
      baseURL: "http://gpu:9000/v1",
      timeoutMs: 300,
    });
  });

  it("passes the goal, turn and tools through to the state", async () => {
    const home = await tempHome();
    const { makeDecider, calls } = fake();
    await decide(
      ["fix it", "--goal", "add login", "--turn", "4", "--tools", "Read, Bash", "--home", home],
      capture().io,
      { makeDecider, env: { OPENROUTER_API_KEY: "k" } },
    );
    expect(calls[0]?.request.state).toMatchObject({
      task_goal: "add login",
      latest_message: "fix it",
      turn_count: 4,
      recent_tools: ["Read", "Bash"],
    });
  });

  it("prints JSON with --json", async () => {
    const home = await tempHome();
    const c = capture();
    await decide(["x", "--json", "--home", home], c.io, {
      makeDecider: fake().makeDecider,
      env: { OPENROUTER_API_KEY: "k" },
    });
    const json = JSON.parse(c.out());
    expect(json).toMatchObject({ ok: true, effort: "low", model: "typesafe/jev-1.13" });
    expect(json.answers.tier.choice).toBe("fast");
  });

  it("fails with a clear message when the key is missing or the decider errors", async () => {
    const home = await tempHome();
    const missing = capture();
    expect(await decide(["x", "--home", home], missing.io, { env: {} })).toBe(1);
    expect(missing.err()).toContain("OPENROUTER_API_KEY is not set");

    const failing = capture();
    const error = {
      ok: false,
      error: { kind: "timeout", message: "decider call timed out", latencyMs: 800 },
    };
    const code = await decide(["x", "--home", home], failing.io, {
      makeDecider: fake(error).makeDecider,
      env: { OPENROUTER_API_KEY: "k" },
    });
    expect(code).toBe(1);
    expect(failing.err()).toContain("failed after 800 ms: decider call timed out");
  });

  it("rejects a missing message and bad options", async () => {
    const home = await tempHome();
    await expect(decide(["--home", home], capture().io)).rejects.toThrow(/give a message/);
    await expect(decide(["x", "--provider", "nope"], capture().io)).rejects.toThrow(
      /unknown provider/,
    );
    await expect(decide(["x", "--turn", "0"], capture().io)).rejects.toThrow(/invalid --turn/);
  });
});
