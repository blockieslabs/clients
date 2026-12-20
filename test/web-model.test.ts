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
    expect(outcomeBadge({ status: "duplicate_ignored", generation: 2 })).toEqual({
      text: "duplicate ignored · generation 2",
      tone: "warn",
    });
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

  it("summarises the auction snapshot and validates role ids", () => {
    const snapshot = {
      runs: {
        R_lot42: { state: { highBid: 120, status: "open", bids: 1, lastBidStatus: "accepted" } },
        R_lot43: { state: { highBid: 0, status: "open", bids: 0 } },
        R_pay: { state: 2 },
      },
      blockies: { lot42: {}, lot43: {}, auctionBrain: {} },
    };
    expect(snapshotStats(snapshot, 2)).toEqual([
      { label: "generation", value: "2" },
      { label: "lot 42 (bid · status)", value: "120 · open" },
      { label: "lot 42 bids", value: "1" },
      { label: "lot 42 last bid", value: "accepted" },
      { label: "lot 43 (bid · status)", value: "0 · open" },
      { label: "payment steps", value: "2" },
      { label: "visible blockies", value: "3" },
    ]);
    expect(snapshotStats({}, 0).map((stat) => stat.value)).toEqual([
      "0",
      "—",
      "—",
      "—",
      "—",
      "—",
      "0",
    ]);
    expect(roleIdError("operator")).toBeNull();
    expect(roleIdError(""));
    expect(roleIdError("bad role")).toMatch(/1-128/);
    expect(prettySnapshot({ a: 1 })).toBe('{\n  "a": 1\n}');
  });
});
