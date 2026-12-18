import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const candidates = [
  process.env.BLOCKIES_WASM_WEB_DIR,
  resolve(root, "..", "core", "pkg-web"),
  resolve(root, "deps", "core", "pkg-web"),
  resolve(root, "core", "pkg-web"),
].filter(Boolean);
const source = candidates.find((candidate) =>
  existsSync(join(candidate, "blockies_wasm.js")),
);
if (!source) {
  console.error("cannot locate pkg-web (set BLOCKIES_WASM_WEB_DIR or build core web bindings)");
  process.exit(1);
}
const target = resolve(root, "web", "generated", "blockies");
// The bindings are imported as a source module by Vite so dev transforms and build hashing
// process the wasm asset; Vite rejects ES-module imports of files under public/.
rmSync(target, { recursive: true, force: true });
rmSync(resolve(root, "web", "public", "blockies"), { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const file of ["blockies_wasm.js", "blockies_wasm_bg.wasm", "blockies_wasm.d.ts"]) {
  cpSync(join(source, file), join(target, file));
}
// wasm-bindgen emits a self-referencing d.ts comment; keep the generated module local.
console.log(`prepared web wasm from ${source} -> web/generated/blockies`);
