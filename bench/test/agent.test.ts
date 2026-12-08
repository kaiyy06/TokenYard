import { describe, expect, it } from "vitest";
import { parseAgentResult } from "../src/agent.js";

describe("parseAgentResult", () => {
  it("reads cost and turns from the last result object", () => {
    const stdout = [
      "some log line",
      JSON.stringify({ type: "result", total_cost_usd: 0.42, num_turns: 7, is_error: false }),
      "",
    ].join("\n");
    expect(parseAgentResult(stdout)).toEqual({ costUsd: 0.42, turns: 7, isError: false });
  });

  it("treats missing or broken output as an error with unknown cost", () => {
    expect(parseAgentResult("")).toEqual({ costUsd: null, turns: null, isError: true });
    expect(parseAgentResult("{not json")).toEqual({ costUsd: null, turns: null, isError: true });
    expect(parseAgentResult(JSON.stringify({ type: "other" }))).toEqual({
      costUsd: null,
      turns: null,
      isError: true,
    });
  });
});
