import { describe, expect, it, vi } from "vitest";
import { runShadowDrills } from "./shadowDrills";

describe("synthetic local CONTROL drills", () => {
  it("executes all asserted scenarios without network access", () => {
    const network = vi.fn(() => {
      throw new Error("network forbidden");
    });
    vi.stubGlobal("fetch", network);
    try {
      const report = runShadowDrills();
      expect(report.version).toBe("synthetic-control-v1");
      expect(report.scenarios.map(s => s.id)).toEqual([
        "unknown-outcome",
        "partial-reserve",
        "stale-duplicate",
        "partial-cancel-race",
        "worker-fencing",
        "expiry-restart",
        "stop-cancel-reduce",
        "database-failure",
      ]);
      expect(report.scenarios.every(s => s.passed)).toBe(true);
      expect(report.scenarios.every(s => s.detail.startsWith("Asserted"))).toBe(
        true
      );
      expect(network).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("is deterministic and isolated across runs and caller mutations", () => {
    const first = runShadowDrills();
    const expected = structuredClone(first);
    first.scenarios[0].passed = false;
    first.scenarios.pop();
    expect(runShadowDrills()).toEqual(expected);
    expect(runShadowDrills()).toEqual(expected);
  });
});
