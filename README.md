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

`web/` is a Vite client over the web-target WASM core, the A4 renderer registry, A3 host views
and the policy editor. It runs the **Midnight Auction** fixture from docs
(`schema/examples/auction-midnight.json`) through browser step callbacks for `auction.proc.lot`,
`auction.proc.pay`, and `auction.proc.captain`:

```sh
# build web bindings in core first: wasm-bindgen --target web --out-dir pkg-web ...
pnpm web:dev        # or pnpm web:build -> web/dist
```

The demo supports:

- placing bids as `bidder` (or switching to `audience` to see authority rejection)
- Captain tick dispatch through the public lot alias as `auctioneer`
- payment charge -> `payment.authorize` outbox request -> Approve/Decline completion -> resend for
  duplicate suppression
- switching between the Full World operator lens and the Public lens (`auctionDesk` only, with
  policy, runs and lot internals redacted through `projectView`)
- visual editing of `policy.roles` and grants through `editPolicy`, preserving live state and
  reloading the core handle at the current generation
- responsive layout, event log, visible snapshot JSON, and keyboard submission (`Cmd/Ctrl+Enter`).

The layout is keyboard accessible; pure auction step callbacks in `web/auction-steps.ts` and UI
model helpers in `web/model.ts` are unit tested. `prepare-web.mjs` copies the wasm bindings and
auction fixture into ignored `web/generated/` before typecheck/build/dev.

## Commands

```sh
pnpm check        # tsc --noEmit && vitest run
```

WASM integration tests run when `../core/pkg/blockies_wasm.js` exists (or `BLOCKIES_WASM_JS` is
set); CI checks out `core`, `docs` and the A2–A4 repositories, builds the WASM bindings and runs
the full suite.
