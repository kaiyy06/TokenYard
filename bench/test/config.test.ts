import { describe, expect, it } from "vitest";
import { parseBenchConfig } from "../src/config.js";

describe("parseBenchConfig", () => {
  it("fills defaults and puts the baseline first", () => {
    const config = parseBenchConfig({
      setups: { jev: { mode: "route" }, baseline: { mode: "off" } },
    });
    expect(config.agent).toEqual({
      command: "claude",
      model: "claude-opus-5-5",
      args: ["--dangerously-skip-permissions"],
      timeoutMs: 30 * 60_000,
    });
    expect(config.repeats).toBe(1);
    expect(config.setups.map((s) => s.name)).toEqual(["baseline", "jev"]);
    expect(config.setups[1]?.settings.mode).toBe("route");
    expect(config.setups[1]?.config).toEqual({ mode: "route" });
  });

  it("requires a baseline with routing off", () => {
    expect(() => parseBenchConfig({ setups: { jev: { mode: "route" } } })).toThrow(
      /"baseline" is required/,
    );
    expect(() => parseBenchConfig({ setups: { baseline: { mode: "shadow" } } })).toThrow(
      /must have mode: off/,
    );
  });

  it("checks each setup as a TokenYard config", () => {
    expect(() =>
      parseBenchConfig({
        setups: { baseline: { mode: "off" }, bad: { mode: "route", decider: { timeout_ms: -1 } } },
      }),
    ).toThrow(/setup "bad": invalid config/);
  });

  it("rejects unknown keys and bad setup names", () => {
    expect(() => parseBenchConfig({ setups: { baseline: { mode: "off" } }, extra: 1 })).toThrow(
      /invalid bench config/,
    );
    expect(() =>
      parseBenchConfig({ setups: { baseline: { mode: "off" }, "Bad Name": {} } }),
    ).toThrow(/invalid bench config/);
  });
});
