#!/usr/bin/env tsx
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Effect } from "effect";
import { Host, MemoryGenerationStore, WasmCorePort, type Json } from "@blockies/host";
import { createQuickJsStepEngine } from "@blockies/adapters";
import {
  RendererRegistry,
  composeScene,
  renderSceneToSvg,
} from "@blockies/render";

export interface CliOptions {
  readonly world?: string;
  readonly step?: string;
  readonly wasm?: string;
  readonly principal?: string;
  readonly roles?: readonly string[];
  readonly endpoint?: string;
  readonly out?: string;
  readonly json?: boolean;
}

export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly generation: number;
  readonly snapshot: Json;
  readonly svg?: string;
}

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

function defaultEndpoint(world: Json): string {
  const process = world?.definitions?.embedded?.processes?.[0];
  const blockieId = Object.keys(world?.blockies ?? {})[0];
  const port = process?.host?.claims?.[0];
  if (!blockieId || !port) return "host.work";
  return `${blockieId}.${port}`;
}

export async function runCli(options: CliOptions = {}): Promise<CliResult> {
  const principal = options.principal ?? "alice";
  const roles = options.roles ?? ["operator"];
  const worldPath = resolve(options.world ?? resolve(fixtures, "demo-world.json"));
  const stepPath = resolve(options.step ?? resolve(fixtures, "demo-step.js"));
  const world = JSON.parse(readFileSync(worldPath, "utf8")) as Json;
  const stepSource = readFileSync(stepPath, "utf8");

  const core = WasmCorePort.load(options.wasm ? resolve(options.wasm) : undefined);
  const host = await Effect.runPromise(
    Host.make({
      store: new MemoryGenerationStore(),
      core,
      initialDocument: world,
      principals: { [principal]: roles },
      views: [{ id: "cli" }],
    }),
  );

  const engine = await createQuickJsStepEngine();
  const process = world.definitions.embedded.processes[0];
  const exportName = typeof process?.step?.export === "string" ? process.step.export : "step";
  const processId = String(process?.id ?? "proc.counter");
  core.registerStep(processId, (snapshot) =>
    engine.execute({ source: stepSource, exportName }, snapshot),
  );

  const session = await Effect.runPromise(host.openSession(principal, "cli"));
  await Effect.runPromise(session.next()); // catch-up generation 0

  const [blockieId, port] = (options.endpoint ?? defaultEndpoint(world)).split(".", 2);
  const outcome = await Effect.runPromise(
    host.submitEvent(principal, {
      id: "cli-1",
      endpoint: { blockie: blockieId, port },
      payload: {},
    }),
  );
  if (outcome.status !== "committed") {
    return {
      exitCode: 1,
      stdout: JSON.stringify({ status: outcome.status, diagnostics: outcome.diagnostics }, null, 2),
      generation: host.generationNumber(),
      snapshot: host.snapshot(),
    };
  }
  const published = await Effect.runPromise(session.next());
  const registry = new RendererRegistry();
  const scene = composeScene(published.snapshot, {
    view: { id: "cli" },
    registry,
    generation: published.generation,
  });
  const svg = renderSceneToSvg(scene, 320, 120);
  if (options.out) writeFileSync(resolve(options.out), svg, "utf8");

  const snapshot = published.snapshot;
  const summary = {
    generation: published.generation,
    status: outcome.status,
    view: published.viewId,
    entityIds: scene.root.children?.map((node) => node.props.entity) ?? [],
    run: snapshot.runs?.R1
      ? { status: snapshot.runs.R1.status, state: snapshot.runs.R1.state }
      : null,
    svgBytes: Buffer.byteLength(svg, "utf8"),
  };
  const stdout = options.json
    ? JSON.stringify({ ...summary, snapshot }, null, 2)
    : [
        `committed generation ${published.generation}`,
        `view ${published.viewId}: entities ${summary.entityIds.join(", ") || "(none)"}`,
        `run R1: ${summary.run?.status ?? "none"} state=${String(summary.run?.state ?? "")}`,
        options.out ? `wrote ${resolve(options.out)} (${summary.svgBytes} bytes)` : svg,
      ].join("\n");

  return {
    exitCode: 0,
    stdout,
    generation: published.generation,
    snapshot,
    ...(options.out ? {} : { svg }),
  };
}

export function parseArgs(argv: readonly string[]): CliOptions {
  const options: { -readonly [K in keyof CliOptions]: CliOptions[K] } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = (): string => {
      i += 1;
      const value = argv[i];
      if (value === undefined) throw new Error(`missing value for ${arg}`);
      return value;
    };
    switch (arg) {
      case "--":
        break;
      case "--world":
        options.world = next();
        break;
      case "--step":
        options.step = next();
        break;
      case "--wasm":
        options.wasm = next();
        break;
      case "--principal":
        options.principal = next();
        break;
      case "--roles":
        options.roles = next().split(",").filter(Boolean);
        break;
      case "--endpoint":
        options.endpoint = next();
        break;
      case "--out":
        options.out = next();
        break;
      case "--json":
        options.json = true;
        break;
      case "--help":
      case "-h":
        options.json = false;
        console.log(
          "usage: blockies-cli [--world file] [--step file] [--wasm path] [--principal id] [--roles a,b] [--endpoint blockie.port] [--out svg] [--json]",
        );
        process.exit(0);
        break;
      default:
        throw new Error(`unknown argument ${arg}`);
    }
  }
  return options;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runCli(parseArgs(process.argv.slice(2)))
    .then((result) => {
      console.log(result.stdout);
      process.exitCode = result.exitCode;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
