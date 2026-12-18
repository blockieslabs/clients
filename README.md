# Blockies Clients (A5)

Thin clients. The reference client here is a runnable CLI demo that wires the whole stack:

```
QuickJS step module (A2)
  → blockies-wasm WorldHandle (A1)
    → Host session loop + memory/SQLite store (A3)
      → RendererRegistry + composeScene + SVG preview (A4)
        → CLI output / SVG file
```

## Run the demo

Build the core WASM bindings (from `blockieslabs/core`; needs `wasm-bindgen`):

```sh
cargo build -p blockies-wasm --target wasm32-unknown-unknown --release
wasm-bindgen --target nodejs --out-dir pkg target/wasm32-unknown-unknown/release/blockies_wasm.wasm
printf '{"type":"commonjs"}\n' > pkg/package.json
```

Then from this repository:

```sh
pnpm install
pnpm demo -- --wasm ../core/pkg/blockies_wasm.js --out /tmp/blockies-demo.svg
```

The default fixture (`fixtures/demo-world.json`) has one Blockie and one process Run. The CLI
registers `fixtures/demo-step.js` through the A2 QuickJS runner, submits the claimable event,
prints the committed generation/state, and renders the committed snapshot to SVG.

Options: `--world`, `--step`, `--wasm`, `--principal`, `--roles a,b`, `--endpoint blockie.port`,
`--out file.svg`, `--json`.

## Browser demo

`web/` is a thin Vite client over the web-target WASM core, the A4 renderer registry and the A3
policy editor:

```sh
# build web bindings in core first: wasm-bindgen --target web --out-dir pkg-web ...
pnpm web:dev        # or pnpm web:build -> web/dist
```

It submits press events to the demo World (button or `Cmd/Ctrl+Enter`), renders each committed
generation to SVG, shows generation/run stats, a recent-events log, the committed snapshot JSON and
lets you edit `policy.roles` and grant scopes through `editPolicy` (validated against the World,
then reloads the core handle). The layout is responsive and keyboard accessible; pure UI model
helpers in `web/model.ts` (status badges, bounded history, stats, role validation) are unit tested.

## Commands

```sh
pnpm check        # tsc --noEmit && vitest run
```

WASM integration tests run when `../core/pkg/blockies_wasm.js` exists (or `BLOCKIES_WASM_JS` is
set); CI checks out `core`, `docs` and the A2–A4 repositories, builds the WASM bindings and runs
the full suite.
