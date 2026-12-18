import { describe, expect, it } from "vitest";
import {
  HISTORY_LIMIT,
  errorBadge,
  historyEntryForOutcome,
  outcomeBadge,
  prettySnapshot,
  pushHistory,
  roleIdError,
  snapshotStats,
} from "../web/model.js";

describe("web client model", () => {
  it("maps committed and rejected outcomes to status badges", () => {
    expect(outcomeBadge({ status: "committed", generation: 3 })).toEqual({
      text: "committed · generation 3",
      tone: "ok",
    });
    expect(
      outcomeBadge({
        status: "rejected",
        generation: 0,
        diagnostics: [{ message: "no grant for bid" }],
      }),
    ).toEqual({ text: "rejected · no grant for bid", tone: "warn" });
    expect(errorBadge("boom")).toEqual({ text: "error · boom", tone: "error" });
  });

  it("keeps recent history newest-first and bounded", () => {
    let history = [] as ReturnType<typeof pushHistory>;
    for (let i = 1; i <= HISTORY_LIMIT + 2; i += 1) {
      history = pushHistory(
        history,
        historyEntryForOutcome(`event-${i}`, { status: "committed", generation: i }),
      );
    }
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0]?.label).toBe(`event-${HISTORY_LIMIT + 2}`);
    expect(history[0]?.generation).toBe(HISTORY_LIMIT + 2);
    expect(history.at(-1)?.label).toBe("event-3");
  });

  it("summarises the demo snapshot and validates role ids", () => {
    const snapshot = {
      runs: { R1: { status: "waiting", state: 2 } },
      blockies: { host: {} },
      policy: { roles: [{ id: "operator" }] },
    };
    expect(snapshotStats(snapshot, 2)).toEqual([
      { label: "generation", value: "2" },
      { label: "run status", value: "waiting" },
      { label: "run state", value: "2" },
      { label: "blockies", value: "1" },
      { label: "roles", value: "1" },
    ]);
    expect(snapshotStats({}, 0).map((stat) => stat.value)).toEqual(["0", "—", "—", "0", "0"]);
    expect(roleIdError("operator")).toBeNull();
    expect(roleIdError(""));
    expect(roleIdError("bad role")).toMatch(/1-128/);
    expect(prettySnapshot({ a: 1 })).toBe('{\n  "a": 1\n}');
  });
});
