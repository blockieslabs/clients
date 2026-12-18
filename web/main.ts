import { RendererRegistry, composeScene, renderSceneToSvg } from "@blockies/render";
import { editPolicy, type PolicyCommand } from "@blockies/host/policy-editor";
import worldFixture from "../fixtures/demo-world.json";

type Json = any;

interface WasmWebModule {
  default(): Promise<unknown>;
  WorldHandle: {
    load(document_json: string): BrowserHandle;
  };
}

interface BrowserHandle {
  generation(): number;
  snapshot(): string;
  submit_event(event_json: string, roles_json: string, owner: boolean): string;
  register_step(process_id: string, callback: (snapshotJson: string) => string): void;
  grant_effect(name: string): void;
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
const applyButton = byId<HTMLButtonElement>("apply-policy");
const statusEl = byId<HTMLSpanElement>("status");
const statsEl = byId<HTMLDivElement>("stats");
const stageEl = byId<HTMLDivElement>("stage");
const policyEl = byId<HTMLTextAreaElement>("policy");
const issuesEl = byId<HTMLPreElement>("policy-issues");

let wasm: WasmWebModule | null = null;
let handle: BrowserHandle | null = null;
let currentWorld: Json = structuredClone(worldFixture);
let registry = new RendererRegistry();

function buildHandle(): void {
  if (!wasm) return;
  handle?.free?.();
  const module = wasm as WasmWebModule & { WorldHandle: { load(doc: string): BrowserHandle } };
  handle = module.WorldHandle.load(JSON.stringify(currentWorld));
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
    .map(([label, value]) => `<div class="stat"><div class="label">${label}</div><div class="value">${String(value)}</div></div>`)
    .join("");
  policyEl.value = JSON.stringify(currentWorld.policy ?? { roles: [] }, null, 2);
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

function applyPolicyEdit(): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(policyEl.value);
  } catch (error) {
    issuesEl.className = "issues";
    issuesEl.textContent = `invalid JSON: ${error instanceof Error ? error.message : String(error)}`;
    return;
  }
  const command: PolicyCommand = { op: "set_policy", policy: parsed as Json };
  const result = editPolicy(currentWorld, [command]);
  if (!result.ok) {
    issuesEl.className = "issues";
    issuesEl.textContent = result.issues.map((issue) => `${issue.code} ${issue.path}: ${issue.message}`).join("\n");
    return;
  }
  currentWorld = result.document!;
  issuesEl.className = "issues ok";
  issuesEl.textContent = "policy valid — reloaded core handle";
  buildHandle();
  render();
}

async function start(): Promise<void> {
  try {
    const module = (await import(/* @vite-ignore */ "/blockies/blockies_wasm.js")) as WasmWebModule;
    await module.default();
    wasm = module;
    registry = new RendererRegistry();
    buildHandle();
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
  issuesEl.textContent = "";
  issuesEl.className = "issues";
  buildHandle();
  render();
  statusEl.textContent = "reset";
});
applyButton.addEventListener("click", applyPolicyEdit);

void start();
