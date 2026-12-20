type Json = any;

/** Step results for the three auction processes in schema/examples/auction-midnight.json. */

export function lotStep(snapshot: Json): Json {
  const state = structuredClone(snapshot?.state ?? {});
  const inbox: Json[] = Array.isArray(snapshot?.inbox) ? snapshot.inbox : [];
  const bid = inbox.find((item) => item?.port === "bid");
  if (!bid) {
    return { state, publish: { price: state.highBid }, wait: { reason: "inbox" } };
  }
  if (state.status !== "open") {
    state.lastBidStatus = "closed";
    return { state, publish: { price: state.highBid }, wait: { reason: "inbox" } };
  }
  const payload = bid.payload ?? {};
  const minIncrement =
    typeof snapshot?.config?.minIncrement === "number" ? snapshot.config.minIncrement : 10;
  const minBid = Number(state.minBid ?? 0);
  const minimum = Math.max(
    minBid,
    state.highBid === 0 ? minBid : Number(state.highBid ?? 0) + minIncrement,
  );
  if (typeof payload.amount !== "number" || payload.amount < minimum) {
    state.lastBidStatus = "too_low";
    return { state, publish: { price: state.highBid }, wait: { reason: "inbox" } };
  }
  state.highBid = payload.amount;
  state.bidder = String(payload.bidder ?? "");
  state.bids = Number(state.bids ?? 0) + 1;
  state.lastBidStatus = "accepted";
  if (typeof payload.atTick === "number" && payload.atTick >= Number(state.closesAt ?? 0) - 30) {
    state.closesAt = Number(state.closesAt ?? 0) + 30;
  }
  return { state, publish: { price: state.highBid }, wait: { reason: "inbox" } };
}

export function payStep(snapshot: Json): Json {
  const inbox: Json[] = Array.isArray(snapshot?.inbox) ? snapshot.inbox : [];
  const ports = inbox.map((item) => item?.port);
  const state = Number(snapshot?.state ?? 0) + 1;
  if (ports.includes("on_charge")) {
    return {
      state,
      effects: [
        { name: "payment.authorize", request: "100", idempotencyKey: "pay-42" },
      ],
      wait: { reason: "inbox" },
    };
  }
  const result = inbox.find((item) => item?.port === "payment_result");
  return {
    state,
    publish: { settled: result?.payload?.status === "ok" },
    wait: { reason: "inbox" },
  };
}

export function captainStep(snapshot: Json): Json {
  return {
    state: Number(snapshot?.state ?? 0) + 1,
    dispatch: [
      {
        to: { composite: "lot42Widget" },
        port: "bid",
        payload: { bidder: "alice", amount: 150, atTick: 95 },
      },
    ],
    wait: { reason: "inbox" },
  };
}

export const auctionSteps: Record<string, (snapshot: Json) => Json> = {
  "auction.proc.lot": lotStep,
  "auction.proc.pay": payStep,
  "auction.proc.captain": captainStep,
};
