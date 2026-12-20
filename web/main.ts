import {
  RendererRegistry,
  composeScene,
  renderSceneToSvg,
  type ReadValue,
  type RenderContext,
  type RenderNode,
  type RendererPackage,
} from "@blockies/render";
import { projectView } from "@blockies/host/views";
import {
  VERBS,
  editPolicy,
  listPolicyTargets,
  summarizePolicy,
  type PolicyCommand,
  type Verb,
} from "@blockies/host/policy-editor";
import auctionFixture from "./generated/auction-midnight.json" with { type: "json" };
import wasmInit, { WorldHandle } from "./generated/blockies/blockies_wasm.js";
import { auctionSteps } from "./auction-steps.ts";
import {
  errorBadge,
  historyEntryForOutcome,
  outcomeBadge,
  prettySnapshot,
  pushHistory,
  roleIdError,
  snapshotStats,
  type HistoryEntry,
  type StatusBadge,
} from "./model.ts";

type Json = any;
type LensId = "full" | "public";
type EffectState = "pending" | "approved" | "declined" | "duplicate";

interface BrowserHandle {
  generation(): number;
  snapshot(): string;
  submit_event(event_json: string, roles_json: string, owner: boolean): string;
  next_transaction(): string | undefined;
  grant_effect(name: string): void;
  deliver_effect_completion(
    request_json: string,
    status: string,
    value_json: string,
    error?: string | null,
  ): string;
  register_step(process_id: string, callback: (snapshotJson: string) => string): void;
  take_outbox(): string;
  free(): void;
}

interface EffectCard {
  readonly entry: Json;
  state: EffectState;
  completion: { readonly status: "ok" | "error"; readonly value: Json; readonly error: string | null };
  outcome?: StatusBadge;
}

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing element #${id}`);
  return element as T;
};

const statusEl = byId<HTMLDivElement>("status");
const statsEl = byId<HTMLDivElement>("stats");
const stageEl = byId<HTMLDivElement>("stage");
const historyEl = byId<HTMLOListElement>("history");
const snapshotJsonEl = byId<HTMLPreElement>("snapshot-json");
const rolesEl = byId<HTMLDivElement>("roles");
const policySummaryEl = byId<HTMLDivElement>("policy-summary");
const issuesEl = byId<HTMLPreElement>("policy-issues");
const effectsEl = byId<HTMLDivElement>("effects");
const roleSelect = byId<HTMLSelectElement>("role-select");
const lotSelect = byId<HTMLSelectElement>("lot-select");
const bidderInput = byId<HTMLInputElement>("bidder-input");
const amountInput = byId<HTMLInputElement>("amount-input");
const tickInput = byId<HTMLInputElement>("tick-input");
const lensSelect = byId<HTMLSelectElement>("lens-select");
const placeBidButton = byId<HTMLButtonElement>("place-bid");
const captainTickButton = byId<HTMLButtonElement>("captain-tick");
const requestPaymentButton = byId<HTMLButtonElement>("request-payment");
const resetButton = byId<HTMLButtonElement>("reset");
const clearHistoryButton = byId<HTMLButtonElement>("clear-history");
const addRoleButton = byId<HTMLButtonElement>("add-role");
const newRoleInput = byId<HTMLInputElement>("new-role-id");

let handle: BrowserHandle | null = null;
let currentWorld: Json = structuredClone(auctionFixture);
let currentLens: LensId = "full";
let history: HistoryEntry[] = [];
let effects: EffectCard[] = [];
let eventCounter = 0;
let busy = false;

const FULL_STAGE_ENTITIES = [
  { blockie: "lot42" },
  { blockie: "lot43" },
  { blockie: "auctionBrain" },
];

function auctionBox(
  entityId: string,
  lineOne: string,
  lineTwo: string,
  fill: string,
  context: RenderContext,
  label: string,
): RenderNode {
  return {
    kind: "group",
    props: { "data-renderer": label },
    children: [
      {
        kind: "box",
        props: {
          x: 0,
          y: 0,
          width: context.geometry.width,
          height: context.geometry.height,
          fill,
          stroke: "#93c5fd",
        },
      },
      { kind: "text", props: { x: 4, y: 13, fill: "#ffffff", text: lineOne }, children: [] },
      { kind: "text", props: { x: 4, y: 27, fill: "#e0f2fe", text: lineTwo }, children: [] },
      { kind: "text", props: { x: 0, y: -4, fill: "#94a3b8", text: entityId }, children: [] },
    ],
  };
}

const ref = (id: string, digest: string) => ({
  id,
  version: "1.0.0",
  digest: `sha256:${digest.repeat(64)}`,
});

function availableValue(context: RenderContext, port: string): Json | undefined {
  const read = context.values?.[port];
  return read?.status === "available" ? read.value : undefined;
}

function runtimeValues(snapshot: Json): Record<string, Record<string, ReadValue>> {
  const values: Record<string, Record<string, ReadValue>> = {};
  for (const run of Object.values<any>(snapshot?.runs ?? {})) {
    if (typeof run?.host !== "string") continue;
    if (run.host === "lot42" || run.host === "lot43") {
      const state = run.state ?? {};
      values[run.host] = {
        price: { status: "available", value: Number(state.highBid ?? 0) },
        status: { status: "available", value: String(state.status ?? "open") },
        bidder: { status: "available", value: String(state.bidder ?? "") },
        bids: { status: "available", value: Number(state.bids ?? 0) },
      };
    } else {
      values[run.host] = {
        step: { status: "available", value: Number(run.state ?? 0) },
      };
    }
  }
  return values;
}

const auctionRenderers: readonly RendererPackage[] = [
  {
    ref: ref("org.auction.render.lot", "a"),
    render(context) {
      const state = context.state ?? {};
      const status = String(availableValue(context, "status") ?? state.status ?? "open");
      const price = Number(availableValue(context, "price") ?? state.highBid ?? 0);
      const fill =
        status === "open"
          ? "#1d4ed8"
          : status === "sold"
            ? "#15803d"
            : status === "unsold"
              ? "#475569"
              : "#9a3412";
      return auctionBox(
        context.entityId,
        context.entityId,
        `${price} · ${status}`,
        fill,
        context,
        "auction.lot",
      );
    },
  },
  {
    ref: ref("org.auction.render.lotPhoto", "b"),
    render(context) {
      return auctionBox(context.entityId, "photo", context.entityId, "#1e293b", context, "auction.photo");
    },
  },
  {
    ref: ref("org.auction.render.settlement", "c"),
    render(context) {
      return auctionBox(
        context.entityId,
        "settlement",
        `step ${String(Number(availableValue(context, "step") ?? context.state ?? 0))}`,
        "#065f46",
        context,
        "auction.settlement",
      );
    },
  },
  {
    ref: ref("org.auction.render.deskBrain", "d"),
    render(context) {
      return auctionBox(
        context.entityId,
        "desk",
        `step ${String(Number(availableValue(context, "step") ?? context.state ?? 0))}`,
        "#6b21a8",
        context,
        "auction.desk",
      );
    },
  },
];

const registry = new RendererRegistry();
for (const renderer of auctionRenderers) registry.register(renderer);

function setStatus(badge: StatusBadge): void {
  statusEl.textContent = badge.text;
  statusEl.dataset.tone = badge.tone;
}

function setBusy(next: boolean): void {
  busy = next;
  const disabled = next || !handle;
  for (const button of [placeBidButton, captainTickButton, requestPaymentButton, resetButton]) {
    button.disabled = disabled;
  }
  effectsEl.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
    button.disabled = disabled;
  });
}

function buildHandle(document: Json = currentWorld, generation = 0): void {
  const previous = handle;
  handle = null;
  previous?.free();
  const snapshot = JSON.stringify(document);
  handle = generation > 0 ? WorldHandle.restore(snapshot, generation) : WorldHandle.load(snapshot);
  handle.grant_effect("payment.authorize");
  for (const [processId, step] of Object.entries(auctionSteps)) {
    handle.register_step(processId, (snapshotJson: string) => {
      const stepSnapshot = JSON.parse(snapshotJson) as Json;
      return JSON.stringify({
        status: "ok",
        result: step(stepSnapshot),
        fuelUsed: 0,
      });
    });
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; type?: string } = {},
  children: Array<Node | string> = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.type) node.setAttribute("type", props.type);
  for (const child of children) node.append(child);
  return node;
}

function describeIssues(issues: readonly { code: string; path: string; message: string }[]): string {
  return issues.map((issue) => `${issue.code} ${issue.path}: ${issue.message}`).join("\n");
}

function showIssues(text: string, ok: boolean): void {
  issuesEl.className = ok ? "issues ok" : "issues";
  issuesEl.textContent = text;
}

function scopeText(scope: Json): string {
  if (scope?.world === true) return "whole World";
  if (Array.isArray(scope?.entities)) {
    if (scope.entities.length === 0) return "no entities";
    return scope.entities.map((entry: Json) => entry.blockie ?? entry.composite ?? "?").join(", ");
  }
  if (Array.isArray(scope?.endpoints)) {
    if (scope.endpoints.length === 0) return "no endpoints";
    return scope.endpoints
      .map((ep: Json) =>
        ep.blockie !== undefined
          ? `${ep.blockie}.${ep.port}`
          : `${ep.composite}.${ep.alias}`,
      )
      .join(", ");
  }
  return "invalid scope";
}

function applyPolicyCommands(commands: PolicyCommand[]): boolean {
  const live = handle ? (JSON.parse(handle.snapshot()) as Json) : currentWorld;
  const result = editPolicy(live, commands);
  if (!result.ok) {
    showIssues(describeIssues(result.issues), false);
    return false;
  }
  const generation = handle ? handle.generation() : 0;
  currentWorld = result.document!;
  showIssues("policy valid — live World restored with updated grants", true);
  buildHandle(currentWorld, generation);
  render();
  return true;
}

function renderRoleOptions(): void {
  const roles: string[] = Array.isArray(currentWorld.policy?.roles)
    ? currentWorld.policy.roles.map((role: Json) => String(role.id))
    : [];
  const previous = roleSelect.value;
  roleSelect.replaceChildren();
  if (roles.length === 0) {
    const option = el("option", { text: "(no roles)" });
    option.value = "";
    roleSelect.append(option);
    roleSelect.disabled = true;
    return;
  }
  roleSelect.disabled = false;
  for (const id of roles) {
    const option = el("option", { text: id });
    option.value = id;
    roleSelect.append(option);
  }
  if (roles.includes(previous)) roleSelect.value = previous;
  else if (roles.includes("bidder")) roleSelect.value = "bidder";
  else roleSelect.value = roles[0]!;
}

function buildGrantForm(roleId: string, world: Json): HTMLElement {
  const form = el("div", { className: "grant-form" });
  const targets = listPolicyTargets(world);
  const verbSelect = el("select");
  verbSelect.setAttribute("aria-label", `Grant verb for ${roleId}`);
  for (const verb of VERBS) {
    const option = el("option", { text: verb });
    option.value = verb;
    verbSelect.append(option);
  }
  const kindSelect = el("select");
  kindSelect.setAttribute("aria-label", `Grant scope kind for ${roleId}`);
  for (const kind of ["world", "entities", "endpoints"]) {
    const option = el("option", { text: kind });
    option.value = kind;
    kindSelect.append(option);
  }
  const targetBox = el("div", { className: "targets" });

  const renderTargets = (): void => {
    targetBox.replaceChildren();
    const kind = kindSelect.value;
    if (kind === "world") {
      targetBox.append(el("span", { className: "muted", text: "All entities and endpoints" }));
      return;
    }
    const list = kind === "entities" ? targets.entities : targets.endpoints;
    if (list.length === 0) {
      targetBox.append(el("span", { className: "muted", text: "No selectable targets in this World" }));
      return;
    }
    for (const target of list) {
      const checkbox = el("input");
      checkbox.type = "checkbox";
      checkbox.value = target.key;
      targetBox.append(el("label", {}, [checkbox, target.label]));
    }
  };
  kindSelect.addEventListener("change", renderTargets);
  renderTargets();

  const row = el("div", { className: "row" }, [verbSelect, kindSelect]);
  const addButton = el("button", { type: "button", text: "Add grant" });
  addButton.addEventListener("click", () => {
    const verb = verbSelect.value as Verb;
    const kind = kindSelect.value;
    let scope: Json;
    if (kind === "world") {
      scope = { world: true };
    } else {
      const selected = [...targetBox.querySelectorAll<HTMLInputElement>("input:checked")].map(
        (input) => input.value,
      );
      if (selected.length === 0) {
        showIssues("select at least one target for the grant scope", false);
        return;
      }
      if (kind === "entities") {
        const entities = selected.map((key) => {
          const target = targets.entities.find((candidate) => candidate.key === key)!;
          return target.ref;
        });
        scope = { entities };
      } else {
        const endpoints = selected.map((key) => {
          const target = targets.endpoints.find((candidate) => candidate.key === key)!;
          return target.endpoint;
        });
        scope = { endpoints };
      }
    }
    applyPolicyCommands([{ op: "add_grant", roleId, grant: { verb, scope } }]);
  });
  form.append(row, targetBox, addButton);
  return form;
}

function renderPolicyEditor(): void {
  const policy = currentWorld.policy ?? { roles: [] };
  const summary = summarizePolicy(policy);
  policySummaryEl.textContent = `${summary.roles} roles · ${summary.grants} grants · deliver ${summary.byVerb.deliver ?? 0} · read ${summary.byVerb.read ?? 0} · mutate ${summary.byVerb.mutate ?? 0} · run ${summary.byVerb.run ?? 0}`;
  rolesEl.replaceChildren();
  const roles: Json[] = Array.isArray(policy.roles) ? policy.roles : [];
  if (roles.length === 0) {
    rolesEl.append(el("p", { className: "hint", text: "No roles yet. Add one below." }));
  }
  for (const role of roles) {
    const card = el("div", { className: "role-card" });
    const head = el("div", { className: "role-head" });
    head.append(el("h3", { text: String(role.id) }));
    const removeRole = el("button", { type: "button", text: "Remove role" });
    removeRole.addEventListener("click", (event) => {
      event.stopPropagation();
      applyPolicyCommands([{ op: "remove_role", roleId: role.id }]);
    });
    head.append(removeRole);
    card.append(head);

    const grants: Json[] = Array.isArray(role.grants) ? role.grants : [];
    if (grants.length === 0) {
      card.append(el("div", { className: "hint", text: "No grants" }));
    }
    grants.forEach((grant, index) => {
      const row = el("div", { className: "grant-row" });
      row.append(
        el("span", {
          className: `verb verb-${String(grant.verb)}`,
          text: String(grant.verb),
        }),
        el("span", { className: "scope-text", text: scopeText(grant.scope) }),
      );
      const removeGrant = el("button", { type: "button", text: "Remove" });
      removeGrant.addEventListener("click", () => {
        applyPolicyCommands([{ op: "remove_grant", roleId: role.id, index }]);
      });
      row.append(removeGrant);
      card.append(row);
    });
    card.append(buildGrantForm(role.id, currentWorld));
    rolesEl.append(card);
  }
  renderRoleOptions();
}

function renderHistory(): void {
  historyEl.replaceChildren();
  if (history.length === 0) {
    historyEl.append(
      el("li", {
        className: "history-empty",
        text: "No events yet. Place a bid as bidder, or tick as auctioneer to start.",
      }),
    );
    return;
  }
  for (const entry of history) {
    const item = el("li", { className: `history-item tone-${entry.tone}` });
    const dot = el("span", { className: "history-dot" });
    const copy = el("span", { className: "history-copy" }, [
      el("span", { className: "history-label", text: entry.label }),
      el("span", { className: "history-detail", text: entry.detail }),
    ]);
    const gen = el("span", {
      className: "history-gen",
      text: entry.generation === null ? "no gen" : `gen ${entry.generation}`,
    });
    item.append(dot, copy, gen);
    historyEl.append(item);
  }
}

function renderEffects(): void {
  effectsEl.replaceChildren();
  if (effects.length === 0) {
    effectsEl.append(
      el("p", {
        className: "hint effect-empty",
        text: "No effect requests yet. As auctioneer, click Request payment to emit payment.authorize.",
      }),
    );
    return;
  }
  for (const card of effects) {
    const entry = card.entry;
    const element = el("div", { className: `effect-card effect-${card.state}` });
    const header = el("div", { className: "effect-head" });
    header.append(
      el("span", { className: "effect-name", text: String(entry.name) }),
      el("span", { className: "effect-state", text: card.state }),
    );
    element.append(header);
    const details = el("div", { className: "effect-details" });
    details.append(
      el("span", { text: `request ${String(entry.request)} · key ${String(entry.idempotencyKey)}` }),
      el("span", { text: `run ${String(entry.run)} · ${String(entry.host)}.${String(entry.completionPort)}` }),
    );
    element.append(details);
    if (card.outcome) {
      element.append(
        el("div", { className: "effect-outcome", text: card.outcome.text }),
      );
    }
    const actions = el("div", { className: "effect-actions" });
    if (card.state === "pending") {
      const approve = el("button", { type: "button", text: "Approve (ok)" });
      approve.addEventListener("click", () => completeEffect(card, "ok", false));
      const decline = el("button", { type: "button", text: "Decline (error)", className: "secondary" });
      decline.addEventListener("click", () => completeEffect(card, "error", false));
      actions.append(approve, decline);
    } else {
      const resend = el("button", { type: "button", text: "Resend completion", className: "secondary small" });
      resend.addEventListener("click", () => completeEffect(card, card.completion.status, true));
      actions.append(resend);
    }
    element.append(actions);
    effectsEl.append(element);
  }
}

function renderStats(snapshot: Json, generation: number): void {
  statsEl.replaceChildren(
    ...snapshotStats(snapshot, generation).map((stat) => {
      const card = el("div", { className: "stat" });
      card.append(
        el("div", { className: "label", text: stat.label }),
        el("div", { className: "value", text: stat.value }),
      );
      return card;
    }),
  );
}

function render(): void {
  if (!handle) return;
  const full = JSON.parse(handle.snapshot()) as Json;
  currentWorld = structuredClone(full);
  const generation = handle.generation();
  const visible =
    currentLens === "public"
      ? projectView(full, {
          id: "public-screen",
          entitySet: [{ composite: "auctionDesk" }],
        })
      : full;
  const scene = composeScene(visible, {
    view:
      currentLens === "public"
        ? { id: "public-screen" }
        : { id: "web", entitySet: FULL_STAGE_ENTITIES },
    registry,
    values: runtimeValues(visible),
    generation,
  });
  stageEl.innerHTML = renderSceneToSvg(scene, 320, 140);
  if (currentLens === "public") {
    stageEl.append(
      el("p", {
        className: "stage-note",
        text: "Public lens: only auctionDesk is visible. Lot internals, bidder state, runs and policy are redacted.",
      }),
    );
  }
  renderStats(visible, generation);
  snapshotJsonEl.textContent = prettySnapshot(visible);
  renderPolicyEditor();
  renderEffects();
  renderHistory();
  setBusy(busy);
}

function drainTransactions(initialOutcome: Json): Json[] {
  if (!handle) return [initialOutcome];
  const outcomes = [initialOutcome];
  let guard = 0;
  while (guard < 20) {
    const next = handle.next_transaction();
    if (next === undefined) break;
    outcomes.push(JSON.parse(next) as Json);
    guard += 1;
  }
  return outcomes;
}

function collectOutbox(): void {
  if (!handle) return;
  const raw = JSON.parse(handle.take_outbox()) as Json[];
  if (!Array.isArray(raw)) return;
  for (const entry of raw) {
    if (typeof entry?.id !== "string") continue;
    if (effects.some((card) => card.entry.id === entry.id)) continue;
    effects.push({
      entry,
      state: "pending",
      completion: { status: "ok", value: null, error: null },
    });
  }
}

function pushError(label: string, message: string): void {
  const badge = errorBadge(message);
  setStatus(badge);
  history = pushHistory(history, {
    label,
    detail: badge.text,
    generation: null,
    tone: "error",
  });
}

function submitAuctionEvent(label: string, event: Json): void {
  if (!handle || busy) return;
  setBusy(true);
  try {
    const outcome = JSON.parse(
      handle.submit_event(JSON.stringify(event), JSON.stringify([roleSelect.value]), false),
    ) as Json;
    const outcomes = drainTransactions(outcome);
    collectOutbox();
    setStatus(outcomeBadge(outcome));
    history = pushHistory(history, historyEntryForOutcome(label, outcome));
    for (const followUp of outcomes.slice(1)) {
      if (followUp.status === "committed") {
        history = pushHistory(history, historyEntryForOutcome(`${label} · follow-up`, followUp));
      }
    }
    render();
  } catch (error) {
    pushError(label, error instanceof Error ? error.message : String(error));
    renderEffects();
    renderHistory();
  } finally {
    setBusy(false);
  }
}

function placeBid(): void {
  if (!roleSelect.value) return;
  const amount = Number(amountInput.value);
  const atTick = Number(tickInput.value);
  if (!Number.isInteger(amount) || amount < 0 || !Number.isInteger(atTick) || atTick < 0) {
    pushError("place bid", "amount and tick must be non-negative integers");
    renderHistory();
    return;
  }
  const bidder = bidderInput.value.trim() || "alice";
  const lot = lotSelect.value;
  submitAuctionEvent(`bid ${lot} · ${bidder} · ${amount} @ ${atTick} · ${roleSelect.value}`, {
    id: `web-${++eventCounter}`,
    endpoint: { composite: lot, alias: "bid" },
    payload: { bidder, amount, atTick },
    origin: roleSelect.value,
  });
}

function captainTick(): void {
  if (!roleSelect.value) return;
  submitAuctionEvent(`captain tick → auctionBrain.tick · ${roleSelect.value}`, {
    id: `web-${++eventCounter}`,
    endpoint: { blockie: "auctionBrain", port: "tick" },
    payload: {},
    origin: roleSelect.value,
  });
}

function requestPayment(): void {
  if (!roleSelect.value) return;
  submitAuctionEvent(`charge → settlement42.on_charge · ${roleSelect.value}`, {
    id: `web-${++eventCounter}`,
    endpoint: { blockie: "settlement42", port: "on_charge" },
    payload: {},
    origin: roleSelect.value,
  });
}

function completeEffect(card: EffectCard, status: "ok" | "error", resend: boolean): void {
  if (!handle || busy) return;
  setBusy(true);
  const label = `effect ${String(card.entry.name)} ${resend ? "redelivered" : status === "ok" ? "approved" : "declined"}`;
  try {
    const value = status === "ok" ? true : null;
    const error = status === "error" ? "declined" : null;
    const outcome = JSON.parse(
      handle.deliver_effect_completion(
        JSON.stringify(card.entry),
        status,
        JSON.stringify(value),
        error,
      ),
    ) as Json;
    const outcomes = drainTransactions(outcome);
    collectOutbox();
    card.completion = { status, value, error };
    card.state = resend ? "duplicate" : status === "ok" ? "approved" : "declined";
    card.outcome = outcomeBadge(outcome);
    setStatus(outcomeBadge(outcome));
    history = pushHistory(history, historyEntryForOutcome(label, outcome));
    for (const followUp of outcomes.slice(1)) {
      if (followUp.status === "committed") {
        history = pushHistory(history, historyEntryForOutcome(`${label} · follow-up`, followUp));
      }
    }
    render();
  } catch (error) {
    pushError(label, error instanceof Error ? error.message : String(error));
    renderEffects();
    renderHistory();
  } finally {
    setBusy(false);
  }
}

function resetDemo(): void {
  if (busy) return;
  currentWorld = structuredClone(auctionFixture);
  currentLens = "full";
  lensSelect.value = "full";
  history = [];
  effects = [];
  eventCounter = 0;
  showIssues("", true);
  buildHandle(currentWorld, 0);
  render();
  setStatus({ text: "reset to initial fixture", tone: "neutral" });
}

async function start(): Promise<void> {
  try {
    await wasmInit();
    buildHandle(currentWorld, 0);
    renderPolicyEditor();
    renderEffects();
    renderHistory();
    render();
    setStatus({ text: "ready", tone: "neutral" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(errorBadge(`failed to load core · ${message}`));
    placeBidButton.disabled = true;
    captainTickButton.disabled = true;
    requestPaymentButton.disabled = true;
    resetButton.disabled = true;
    console.error(error);
  }
}

placeBidButton.addEventListener("click", () => placeBid());
captainTickButton.addEventListener("click", () => captainTick());
requestPaymentButton.addEventListener("click", () => requestPayment());
resetButton.addEventListener("click", () => resetDemo());
lensSelect.addEventListener("change", () => {
  currentLens = lensSelect.value === "public" ? "public" : "full";
  render();
});
clearHistoryButton.addEventListener("click", () => {
  history = [];
  renderHistory();
});
newRoleInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") addRoleButton.click();
});
addRoleButton.addEventListener("click", () => {
  const id = newRoleInput.value.trim();
  const validation = roleIdError(id);
  if (validation) {
    showIssues(validation, false);
    return;
  }
  const roles: Json[] = Array.isArray(currentWorld.policy?.roles) ? currentWorld.policy.roles : [];
  if (roles.some((role) => role.id === id)) {
    showIssues(`role ${id} already exists`, false);
    return;
  }
  if (applyPolicyCommands([{ op: "add_role", role: { id, grants: [] } }])) {
    newRoleInput.value = "";
  }
});
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    placeBid();
  }
});

void start();
