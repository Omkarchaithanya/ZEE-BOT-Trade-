// Local CONTROL model only. No prices, instruments, trade payloads, network,
// credentials, application DB, or adapters. These are NOT broker sandbox tests.
export type ShadowDrillReport = {
  version: string;
  scenarios: Array<{
    id: string;
    title: string;
    passed: boolean;
    detail: string;
  }>;
};
type State = {
  phase:
    | "ready"
    | "working"
    | "unknown"
    | "cancel-pending"
    | "closed"
    | "expired";
  held: number;
  completed: number;
  sequence: number;
  worker: string;
  fence: number;
  leaseUntil: number;
  stopped: boolean;
  cancelRequested: boolean;
  reducing: boolean;
  quarantined: boolean;
};
const seed = (): State => ({
  phase: "working",
  held: 10,
  completed: 0,
  sequence: 0,
  worker: "worker-a",
  fence: 1,
  leaseUntil: 100,
  stopped: false,
  cancelRequested: false,
  reducing: false,
  quarantined: false,
});
type Event =
  | { kind: "uncertain" }
  | { kind: "update"; sequence: number; completed: number; terminal: boolean }
  | { kind: "claim"; worker: string; now: number }
  | { kind: "worker-step"; worker: string; fence: number; now: number }
  | { kind: "restart" }
  | { kind: "stop" }
  | { kind: "cancel" }
  | { kind: "reduce" };
function invariant(state: State) {
  if (
    state.held < 0 ||
    state.completed < 0 ||
    state.completed > 10 ||
    !Number.isInteger(state.held) ||
    !Number.isInteger(state.completed)
  )
    throw new Error("invalid control capacity");
  if (state.phase !== "closed" && state.held + state.completed !== 10)
    throw new Error("possible remaining capacity must stay held");
}
function step(before: State, event: Event): State {
  const state = { ...before };
  switch (event.kind) {
    case "uncertain":
      if (state.phase !== "closed") state.phase = "unknown";
      break;
    case "update":
      if (event.sequence <= state.sequence || state.phase === "closed")
        return state;
      if (
        !Number.isSafeInteger(event.sequence) ||
        !Number.isSafeInteger(event.completed) ||
        event.completed < state.completed ||
        event.completed > 10
      )
        return state;
      state.sequence = event.sequence;
      state.completed = event.completed;
      state.held = event.terminal ? 0 : 10 - state.completed;
      state.phase = event.terminal
        ? "closed"
        : state.cancelRequested
          ? "cancel-pending"
          : "working";
      break;
    case "claim":
      if (event.now < state.leaseUntil) return state;
      state.worker = event.worker;
      state.fence++;
      state.leaseUntil = event.now + 100;
      state.phase = "unknown"; // New worker reconciles; no automatic resume.
      break;
    case "worker-step":
      if (
        event.worker !== state.worker ||
        event.fence !== state.fence ||
        event.now >= state.leaseUntil ||
        state.quarantined ||
        state.stopped ||
        state.phase !== "ready"
      )
        return state;
      state.phase = "working";
      break;
    case "restart":
      if (state.phase !== "closed") state.phase = "expired";
      state.worker = "";
      state.fence++;
      state.leaseUntil = 0;
      break;
    case "stop":
      state.stopped = true;
      break;
    case "cancel":
      if (state.phase !== "closed") {
        state.cancelRequested = true;
        state.phase = "cancel-pending";
      }
      break;
    case "reduce":
      // A local intention marker, not a dispatch or simulated fill.
      if (state.phase !== "closed" && !state.quarantined) state.reducing = true;
      break;
  }
  invariant(state);
  return state;
}
function persistStep(
  before: State,
  event: Event,
  save: (state: State) => void
): State {
  const candidate = step(before, event);
  try {
    save(candidate);
    return candidate;
  } catch {
    // Never expose an uncommitted release of held capacity as successful.
    return { ...before, quarantined: true, stopped: true };
  }
}
function assert(condition: boolean, detail: string): asserts condition {
  if (!condition) throw new Error(detail);
}

export function runShadowDrills(): ShadowDrillReport {
  const scenarios: ShadowDrillReport["scenarios"] = [];
  function drill(id: string, title: string, run: () => string) {
    try {
      const detail = run();
      scenarios.push({ id, title, passed: true, detail });
    } catch {
      scenarios.push({
        id,
        title,
        passed: false,
        detail:
          "An asserted local control transition failed; no live system was exercised.",
      });
    }
  }
  drill(
    "unknown-outcome",
    "Unknown outcome retains possible remaining capacity",
    () => {
      const s = step(seed(), { kind: "uncertain" });
      assert(
        s.phase === "unknown" && s.held === 10 && s.completed === 0,
        "unknown must retain reserve"
      );
      return "Asserted working → unknown; all 10 synthetic control slots remain held.";
    }
  );
  drill(
    "partial-reserve",
    "Partial progress preserves possible remaining",
    () => {
      let s = step(seed(), {
        kind: "update",
        sequence: 1,
        completed: 3,
        terminal: false,
      });
      assert(s.completed === 3 && s.held === 7, "partial reserve");
      s = step(s, { kind: "uncertain" });
      assert(s.phase === "unknown" && s.held === 7, "unknown partial reserve");
      return "Asserted partial progress 3/10, held 7/10, then unknown without reserve release.";
    }
  );
  drill(
    "stale-duplicate",
    "Stale, duplicate and regressive updates are ignored",
    () => {
      const s = step(seed(), {
        kind: "update",
        sequence: 4,
        completed: 3,
        terminal: false,
      });
      for (const event of [
        { kind: "update", sequence: 4, completed: 8, terminal: true },
        { kind: "update", sequence: 3, completed: 9, terminal: true },
        { kind: "update", sequence: 5, completed: 2, terminal: true },
      ] as const)
        assert(
          JSON.stringify(step(s, event)) === JSON.stringify(s),
          "must ignore invalid update"
        );
      return "Asserted unchanged state for duplicate sequence, stale sequence, and regressive cumulative progress.";
    }
  );
  drill(
    "partial-cancel-race",
    "Partial progress races cancellation acknowledgement",
    () => {
      let s = step(seed(), {
        kind: "update",
        sequence: 1,
        completed: 3,
        terminal: false,
      });
      s = step(s, { kind: "cancel" });
      assert(
        s.phase === "cancel-pending" && s.held === 7,
        "cancel request is not terminal"
      );
      s = step(s, {
        kind: "update",
        sequence: 2,
        completed: 5,
        terminal: false,
      });
      assert(
        s.phase === "cancel-pending" && s.completed === 5 && s.held === 5,
        "late partial race"
      );
      s = step(s, {
        kind: "update",
        sequence: 3,
        completed: 5,
        terminal: true,
      });
      assert(
        s.phase === "closed" && s.held === 0 && s.completed === 5,
        "terminal releases remainder only"
      );
      const late = step(s, {
        kind: "update",
        sequence: 4,
        completed: 10,
        terminal: false,
      });
      assert(
        JSON.stringify(late) === JSON.stringify(s),
        "terminal cannot reopen"
      );
      return "Asserted held 7 → cancel-pending → late progress with held 5 → terminal release; terminal state cannot reopen.";
    }
  );
  drill(
    "worker-fencing",
    "Lease ownership and fencing reject old workers",
    () => {
      const original = seed();
      const denied = step(original, {
        kind: "claim",
        worker: "worker-b",
        now: 99,
      });
      assert(
        denied.worker === "worker-a" && denied.fence === 1,
        "active lease cannot be stolen"
      );
      const claimed = step(original, {
        kind: "claim",
        worker: "worker-b",
        now: 100,
      });
      assert(
        claimed.worker === "worker-b" &&
          claimed.fence === 2 &&
          claimed.phase === "unknown",
        "new claim fences and reconciles"
      );
      const ready: State = { ...claimed, phase: "ready" };
      assert(
        step(ready, {
          kind: "worker-step",
          worker: "worker-a",
          fence: 1,
          now: 101,
        }).phase === "ready",
        "old worker rejected"
      );
      assert(
        step(ready, {
          kind: "worker-step",
          worker: "worker-b",
          fence: 1,
          now: 101,
        }).phase === "ready",
        "old fence rejected"
      );
      assert(
        step(ready, {
          kind: "worker-step",
          worker: "worker-b",
          fence: 2,
          now: 101,
        }).phase === "working",
        "current owner accepted"
      );
      return "Asserted lease exclusion, fence increment, old-owner rejection, old-fence rejection, and current-fence transition.";
    }
  );
  drill("expiry-restart", "Expiry and restart cannot silently resume", () => {
    const ready: State = { ...seed(), phase: "ready" };
    assert(
      step(ready, {
        kind: "worker-step",
        worker: "worker-a",
        fence: 1,
        now: 100,
      }).phase === "ready",
      "expired lease rejected"
    );
    const restarted = step(seed(), { kind: "restart" });
    assert(
      restarted.phase === "expired" &&
        restarted.held === 10 &&
        restarted.worker === "" &&
        restarted.fence === 2,
      "restart preserves uncertainty"
    );
    const attempted = step(restarted, {
      kind: "worker-step",
      worker: "worker-a",
      fence: 1,
      now: 101,
    });
    assert(
      attempted.phase === "expired" && attempted.held === 10,
      "restart cannot resume"
    );
    return "Asserted expiry-boundary rejection and restart invalidation with held capacity retained; old worker cannot resume.";
  });
  drill(
    "stop-cancel-reduce",
    "Stop, cancel and reducing are distinct controls",
    () => {
      const stopped = step(seed(), { kind: "stop" });
      assert(
        stopped.stopped &&
          !stopped.cancelRequested &&
          !stopped.reducing &&
          stopped.held === 10 &&
          stopped.phase === "working",
        "stop is not cancel"
      );
      const reduced = step(stopped, { kind: "reduce" });
      assert(
        reduced.reducing &&
          reduced.stopped &&
          !reduced.cancelRequested &&
          reduced.held === 10,
        "reduce marker is not completion"
      );
      const canceled = step(reduced, { kind: "cancel" });
      assert(
        canceled.cancelRequested &&
          canceled.phase === "cancel-pending" &&
          canceled.held === 10,
        "cancel request not acknowledgement"
      );
      const ready: State = { ...stopped, phase: "ready" };
      assert(
        step(ready, {
          kind: "worker-step",
          worker: "worker-a",
          fence: 1,
          now: 1,
        }).phase === "ready",
        "stop blocks new work"
      );
      return "Asserted stop blocks new work without canceling; reducing is intention only; cancel awaits terminal confirmation and keeps reserve.";
    }
  );
  drill(
    "database-failure",
    "Synthetic persistence failure quarantines uncommitted progress",
    () => {
      const before = seed();
      const failed = persistStep(
        before,
        { kind: "update", sequence: 1, completed: 4, terminal: true },
        () => {
          throw new Error("synthetic save failure");
        }
      );
      assert(
        failed.held === 10 &&
          failed.completed === 0 &&
          failed.sequence === 0 &&
          failed.quarantined &&
          failed.stopped,
        "failure must preserve committed state"
      );
      assert(
        step(
          { ...failed, phase: "ready" },
          { kind: "worker-step", worker: "worker-a", fence: 1, now: 1 }
        ).phase === "ready",
        "quarantine blocks work"
      );
      let saved: State | undefined;
      const succeeded = persistStep(
        before,
        { kind: "update", sequence: 1, completed: 4, terminal: true },
        candidate => {
          saved = candidate;
        }
      );
      assert(
        saved === succeeded &&
          succeeded.held === 0 &&
          succeeded.completed === 4,
        "successful save required for progress"
      );
      assert(
        before.held === 10 && !before.quarantined,
        "input state remains immutable"
      );
      return "Asserted thrown local save retains prior state/reserve and quarantines; successful local save publishes transition. No application DB touched.";
    }
  );
  return { version: "synthetic-control-v1", scenarios };
}
