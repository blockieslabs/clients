export type StatusTone = "neutral" | "ok" | "warn" | "error";

export interface StatusBadge {
  readonly text: string;
  readonly tone: StatusTone;
}

export interface HistoryEntry {
  readonly label: string;
  readonly detail: string;
  readonly generation: number | null;
  readonly tone: StatusTone;
}

export interface Stat {
  readonly label: string;
  readonly value: string;
}

type Json = any;

export const HISTORY_LIMIT = 8;
export const ROLE_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

export function outcomeBadge(outcome: Json): StatusBadge {
  const status = typeof outcome?.status === "string" ? outcome.status : "unknown";
  if (status === "committed") {
    return { text: `committed · generation ${String(outcome.generation ?? "?")}`, tone: "ok" };
  }
  const diagnostic = outcome?.diagnostics?.[0];
  const detail =
    typeof diagnostic?.message === "string" && diagnostic.message.length > 0
      ? diagnostic.message
      : "";
  if (status === "rejected") {
    return { text: detail ? `rejected · ${detail}` : "rejected", tone: "warn" };
  }
  if (status === "duplicate_ignored" || status === "discarded_terminal") {
    const label = status === "duplicate_ignored" ? "duplicate ignored" : "discarded";
    return { text: `${label} · generation ${String(outcome.generation ?? "?")}`, tone: "warn" };
  }
  return { text: detail ? `${status} · ${detail}` : status, tone: "error" };
}

export function errorBadge(message: string): StatusBadge {
  return { text: `error · ${message}`, tone: "error" };
}

export function historyEntryForOutcome(label: string, outcome: Json): HistoryEntry {
  const badge = outcomeBadge(outcome);
  return {
    label,
    detail: badge.text,
    generation: typeof outcome?.generation === "number" ? outcome.generation : null,
    tone: badge.tone,
  };
}

export function pushHistory(
  history: readonly HistoryEntry[],
  entry: HistoryEntry,
  limit = HISTORY_LIMIT,
): HistoryEntry[] {
  return [entry, ...history].slice(0, limit);
}

export function snapshotStats(snapshot: Json, generation: number): Stat[] {
  const lot42 = snapshot?.runs?.R_lot42?.state;
  const lot43 = snapshot?.runs?.R_lot43?.state;
  const pay = snapshot?.runs?.R_pay?.state;
  const visibleBlockies = Object.keys(snapshot?.blockies ?? {}).length;
  const lotValue = (state: Json): string =>
    state ? `${String(state.highBid ?? 0)} · ${String(state.status ?? "?")}` : "—";
  return [
    { label: "generation", value: String(generation) },
    { label: "lot 42 (bid · status)", value: lotValue(lot42) },
    { label: "lot 42 bids", value: lot42 ? String(lot42.bids ?? 0) : "—" },
    { label: "lot 42 last bid", value: lot42 ? String(lot42.lastBidStatus ?? "—") : "—" },
    { label: "lot 43 (bid · status)", value: lotValue(lot43) },
    { label: "payment steps", value: pay === undefined ? "—" : String(pay) },
    { label: "visible blockies", value: String(visibleBlockies) },
  ];
}

export function roleIdError(id: string): string | null {
  if (!ROLE_ID_PATTERN.test(id)) {
    return "role id must be 1-128 characters using letters, digits, _ . : -";
  }
  return null;
}

export function prettySnapshot(snapshot: Json): string {
  return JSON.stringify(snapshot, null, 2);
}
