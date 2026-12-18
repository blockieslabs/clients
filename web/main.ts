import { RendererRegistry, composeScene, renderSceneToSvg } from "@blockies/render";
import {
  VERBS,
  editPolicy,
  listPolicyTargets,
  summarizePolicy,
  type PolicyCommand,
  type Verb,
} from "@blockies/host/policy-editor";
import worldFixture from "../fixtures/demo-world.json" with { type: "json" };

type Json = any;

interface WasmWebModule {
  default(): Promise<unknown>;
  WorldHandle: { load(document_json: string): BrowserHandle };
}

interface BrowserHandle {
  generation(): number;
  snapshot(): string;
  submit_event(event_json: string, roles_json: string, owner: boolean): string;
  register_step(process_id: string, callback: (snapshotJson: string) => string): void;
  take_outbox(): string;
  free?(): void;
}

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing element #${id}`);
  return element as T;
};

const pressButton = byId<HTMLButtonElement>("press");
const resetButton = byId<HTMLButtonElement>("reset");
const addRoleButton = byId<HTMLButtonElement>("add-role");
const newRoleInput = byId<HTMLInputElement>("new-role-id");
const statusEl = byId<HTMLSpanElement>("status");
const statsEl = byId<HTMLDivElement>("stats");
const stageEl = byId<HTMLDivElement>("stage");
const rolesEl = byId<HTMLDivElement>("roles");
const policySummaryEl = byId<HTMLDivElement>("policy-summary");
const issuesEl = byId<HTMLPreElement>("policy-issues");

let wasm: WasmWebModule | null = null;
let handle: BrowserHandle | null = null;
let currentWorld: Json = structuredClone(worldFixture);
const registry = new RendererRegistry();

function buildHandle(): void {
  if (!wasm) return;
  handle?.free?.();
  handle = wasm.WorldHandle.load(JSON.stringify(currentWorld));
  handle.register_step("proc.counter", (snapshotJson: string) => {
    const snapshot = JSON.parse(snapshotJson) as Json;
    return JSON.stringify({
      status: "ok",
      result: {
        state: Number(snapshot.state) + 1,
        publish: { count: Number(snapshot.state) + 1 },
        wait: { reason: "inbox" },
      },
      fuelUsed: 0,
    });
  });
}

function scopeText(scope: Json, world: Json): string {
  if (scope?.world === true) return "whole World";
  if (Array.isArray(scope?.entities)) {
    if (scope.entities.length === 0) return "no entities";
    return scope.entities
      .map((ref: Json) => ref.blockie ?? ref.composite ?? "?")
      .join(", ");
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
  void world;
  return "invalid scope";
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

function applyPolicyCommands(commands: PolicyCommand[]): boolean {
  const result = editPolicy(currentWorld, commands);
  if (!result.ok) {
    showIssues(describeIssues(result.issues), false);
    return false;
  }
  currentWorld = result.document!;
  showIssues("policy valid — core handle reloaded", true);
  buildHandle();
  render();
  return true;
}

function buildGrantForm(roleId: string, world: Json): HTMLElement {
  const form = el("div", { className: "grant-form" });
  const targets = listPolicyTargets(world);
  const verbSelect = el("select");
  for (const verb of VERBS) {
    const option = el("option", { text: verb });
    option.value = verb;
    verbSelect.append(option);
  }
  const kindSelect = el("select");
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
      const label = el("label", {}, [checkbox, target.label]);
      targetBox.append(label);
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
  policySummaryEl.textContent = `${summary.roles} roles · ${summary.grants} grants · deliver ${summary.byVerb.deliver} · read ${summary.byVerb.read} · mutate ${summary.byVerb.mutate} · run ${summary.byVerb.run}`;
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
        el("span", { className: "scope-text", text: scopeText(grant.scope, currentWorld) }),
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
}

function render(): void {
  if (!handle) return;
  const snapshot = JSON.parse(handle.snapshot()) as Json;
  const generation = handle.generation();
  const scene = composeScene(snapshot, { view: { id: "web" }, registry, generation });
  stageEl.innerHTML = renderSceneToSvg(scene, 300, 110);
  const run = snapshot.runs?.R1;
  statsEl.innerHTML = [
    ["generation", generation],
    ["run status", run?.status ?? "—"],
    ["run state", run?.state ?? "—"],
  ]
    .map(
      ([label, value]) =>
        `<div class="stat"><div class="label">${label}</div><div class="value">${String(value)}</div></div>`,
    )
    .join("");
  renderPolicyEditor();
}

async function submitPress(): Promise<void> {
  if (!handle) return;
  pressButton.disabled = true;
  try {
    const outcome = JSON.parse(
      handle.submit_event(
        JSON.stringify({ id: "web-1", endpoint: { blockie: "host", port: "work" }, payload: {} }),
        JSON.stringify(["operator"]),
        false,
      ),
    ) as Json;
    handle.take_outbox();
    statusEl.textContent =
      outcome.status === "committed"
        ? `committed generation ${outcome.generation}`
        : `${outcome.status}: ${outcome.diagnostics?.[0]?.message ?? ""}`;
    render();
  } catch (error) {
    statusEl.textContent = `error: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    pressButton.disabled = false;
  }
}

async function start(): Promise<void> {
  try {
    const wasmUrl = "/blockies/blockies_wasm.js";
    const module = (await import(/* @vite-ignore */ wasmUrl)) as WasmWebModule;
    await module.default();
    wasm = module;
    buildHandle();
    renderPolicyEditor();
    render();
    statusEl.textContent = "ready";
  } catch (error) {
    statusEl.textContent = `failed to load core: ${error instanceof Error ? error.message : String(error)}`;
    console.error(error);
  }
}

pressButton.addEventListener("click", () => void submitPress());
resetButton.addEventListener("click", () => {
  currentWorld = structuredClone(worldFixture);
  showIssues("", true);
  buildHandle();
  render();
  statusEl.textContent = "reset";
});
addRoleButton.addEventListener("click", () => {
  const id = newRoleInput.value.trim();
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(id)) {
    showIssues("role id must be 1-128 characters", false);
    return;
  }
  if (applyPolicyCommands([{ op: "add_role", role: { id, grants: [] } }])) {
    newRoleInput.value = "";
  }
});

void start();
