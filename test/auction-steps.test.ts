import { describe, expect, it } from "vitest";
import { auctionSteps, captainStep, lotStep, payStep } from "../web/auction-steps.js";

const baseState = {
  status: "open",
  minBid: 100,
  highBid: 0,
  bidder: "",
  bids: 0,
  closesAt: 100,
  lastBidStatus: "none",
};

function snapshot(overrides: any = {}) {
  return {
    generation: 0,
    state: structuredClone(baseState),
    config: { minIncrement: 10 },
    reads: {},
    inbox: [],
    ...overrides,
  };
}

describe("auction web step callbacks", () => {
  it("accepts a valid bid and extends closesAt inside the anti-sniping window", () => {
    const result = lotStep(
      snapshot({
        inbox: [{ port: "bid", payload: { bidder: "alice", amount: 120, atTick: 80 } }],
      }),
    );
    expect(result.state).toMatchObject({
      highBid: 120,
      bidder: "alice",
      bids: 1,
      lastBidStatus: "accepted",
      closesAt: 130,
    });
    expect(result.publish).toEqual({ price: 120 });
  });

  it("rejects a low bid and a bid after the increment", () => {
    const low = lotStep(
      snapshot({
        inbox: [{ port: "bid", payload: { bidder: "bob", amount: 90, atTick: 10 } }],
      }),
    );
    expect(low.state).toMatchObject({ highBid: 0, bids: 0, lastBidStatus: "too_low" });

    const state = { ...baseState, highBid: 120, bids: 1 };
    const under = lotStep({
      state,
      config: { minIncrement: 10 },
      inbox: [{ port: "bid", payload: { bidder: "bob", amount: 129, atTick: 10 } }],
    });
    expect(under.state).toMatchObject({ highBid: 120, bids: 1, lastBidStatus: "too_low" });
  });

  it("closes bids on a sold lot and leaves normal inbox wake untouched", () => {
    const closed = lotStep({
      state: { ...baseState, status: "sold" },
      config: { minIncrement: 10 },
      inbox: [{ port: "bid", payload: { bidder: "bob", amount: 500, atTick: 10 } }],
    });
    expect(closed.state.lastBidStatus).toBe("closed");
    expect(closed.state.highBid).toBe(0);
    const idle = lotStep(snapshot());
    expect(idle.publish).toEqual({ price: 0 });
    expect(idle.wait).toEqual({ reason: "inbox" });
  });

  it("returns a payment effect request on charge and publishes settlement on completion", () => {
    const charge = payStep(snapshot({ state: 0, inbox: [{ port: "on_charge", payload: {} }] }));
    expect(charge).toMatchObject({
      state: 1,
      effects: [
        { name: "payment.authorize", request: "100", idempotencyKey: "pay-42" },
      ],
    });
    const ok = payStep(
      snapshot({ state: 1, inbox: [{ port: "payment_result", payload: { status: "ok" } }] }),
    );
    expect(ok.publish).toEqual({ settled: true });
    const declined = payStep(
      snapshot({ state: 1, inbox: [{ port: "payment_result", payload: { status: "error" } }] }),
    );
    expect(declined.publish).toEqual({ settled: false });
  });

  it("dispatches the Captain tick to the public lot 42 bid alias", () => {
    expect(captainStep(snapshot({ state: 0 }))).toMatchObject({
      state: 1,
      dispatch: [
        {
          to: { composite: "lot42Widget" },
          port: "bid",
          payload: { bidder: "alice", amount: 150, atTick: 95 },
        },
      ],
    });
    expect(Object.keys(auctionSteps).sort()).toEqual([
      "auction.proc.captain",
      "auction.proc.lot",
      "auction.proc.pay",
    ]);
  });
});
