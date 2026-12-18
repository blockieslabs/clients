import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, runCli } from "../src/cli.js";

const wasmCandidates = [
  process.env.BLOCKIES_WASM_JS,
  resolve("..", "core", "pkg", "blockies_wasm.js"),
  resolve("core", "pkg", "blockies_wasm.js"),
  resolve("deps", "core", "pkg", "blockies_wasm.js"),
].filter((candidate): candidate is string => Boolean(candidate));
const wasmPath = wasmCandidates.find((candidate) => existsSync(candidate));
const available = wasmPath !== undefined;

describe("CLI argument parsing", () => {
  it("parses options and rejects missing/unknown arguments", () => {
    expect(
      parseArgs([
        "--wasm",
        "x.js",
        "--principal",
        "bob",
        "--roles",
        "operator,auditor",
        "--endpoint",
        "host.work",
        "--json",
      ]),
    ).toEqual({
      wasm: "x.js",
      principal: "bob",
      roles: ["operator", "auditor"],
      endpoint: "host.work",
      json: true,
    });
    expect(parseArgs(["--", "--roles", "operator"])).toEqual({ roles: ["operator"] });
    expect(() => parseArgs(["--wasm"])).toThrow(/missing value/);
    expect(() => parseArgs(["--bogus"])).toThrow(/unknown argument/);
  });
});

describe.skipIf(!available)("A5 CLI end-to-end", () => {
  it("runs the QuickJS step through the WASM core, hosts, renders SVG and writes output", async () => {
    const dir = mkdtempSync(join(tmpdir(), "blockies-cli-"));
    try {
      const out = join(dir, "demo.svg");
      const result = await runCli({ wasm: wasmPath!, out });
      expect(result.exitCode).toBe(0);
      expect(result.generation).toBe(1);
      expect(result.snapshot.runs.R1.status).toBe("waiting");
      expect(result.snapshot.runs.R1.state).toBe(1);
      expect(result.stdout).toContain("committed generation 1");
      expect(result.stdout).toContain("entities host");
      expect(result.stdout).toContain("run R1: waiting state=1");
      const svg = readFileSync(out, "utf8");
      expect(svg).toContain("<svg");
      expect(svg).toContain('data-entity="host"');
      expect(svg).toContain("Press me");
      expect(result.stdout).toContain("wrote");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports JSON output and rejects unauthorised principals at the host/core boundary", async () => {
    const ok = await runCli({ wasm: wasmPath!, json: true });
    expect(ok.exitCode).toBe(0);
    const parsed = JSON.parse(ok.stdout);
    expect(parsed.generation).toBe(1);
    expect(parsed.run).toEqual({ status: "waiting", state: 1 });
    expect(parsed.snapshot.runs.R1.state).toBe(1);

    const denied = await runCli({ wasm: wasmPath!, roles: [] });
    expect(denied.exitCode).toBe(1);
    expect(denied.stdout).toContain('"status": "rejected"');
    expect(denied.generation).toBe(0);
  });
});
