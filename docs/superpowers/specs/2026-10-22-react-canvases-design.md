# React canvases

## Goal
Agents write canvases as one TSX module instead of a free-form HTML page. The app compiles it, runs it against a small bundled kit (React, KaTeX, collapsibles, checklists, tables, charts, persisted state), and shows it in the same sandboxed frame as today. No CDNs, no network. HTML canvases keep working unchanged.

## Module contract
- One self-contained TSX file with `export default function Canvas()`.
- Imports only from `react` and `boathouse/canvas`; anything else fails at compile time (`cannot import "x"`). Data is embedded inline.
- Stateful kit components take a stable `id`. `useCanvasState(key, initial)` is `useState` persisted per canvas.
- The agent changes it with `canvas_edit` `str_replace` (or `replace_all {tsx}`); `canvas_create {title, tsx}`.

## Data model
`Canvas` and `CanvasVersion` gain optional `format: 'html' | 'tsx'` (missing = html). The body stays in `html` (TSX source for tsx canvases), so versions, str_replace, restore and history are unchanged. Documents are JSON in Coll tables, so there is no SQL migration. `format` is carried on each version row (`versioned` `extra`), so restoring an old version restores its format.

## Compile (server)
`plugins/canvas/compile.ts`: sucrase (`typescript`, `jsx`, `imports`; classic JSX, `React` is injected by the runtime) produces CommonJS. Every `require("x")` in the output must be `react` or `boathouse/canvas`. `canvas_create`/`canvas_edit` compile before writing; a failure throws the sucrase error (with `(line:col)`) back to the agent and writes nothing. `GET /api/canvases/:id/versions/:v` additionally returns `format` and, for tsx, the compiled `js` (cached per canvas version in a small Map).

## Kit (desktop)
`packages/desktop/src/canvas-kit/`: `kit.tsx` (components) and `runtime.tsx` (entry). `scripts/build-canvas-kit.mjs` bundles React 18, ReactDOM, KaTeX (CSS with woff2 fonts inlined) and the kit into `out/canvas-kit/runtime.js` (IIFE). It runs in `dev`, `build` (so `pnpm package`) and `e2e`; electron-builder already ships `out/**`.
Exports: `Section {id,title,defaultOpen}`, `Checkbox {id,label,defaultChecked}`, `Checklist {id,items}`, `Table {columns,rows}` (click header to sort), `BarChart {data}`, `LineChart {data | series}` (hand-written SVG), `Math {tex,block}`, `useCanvasState`. Neutral CSS, light/dark via `prefers-color-scheme`.
The runtime evaluates the module with `new Function('require','module','exports','React', js)`, `require` knowing only the two modules, and renders the default export into `#root` inside an error boundary that prints the error.

## Serving and sandbox
`canvas://c/<id>/<v>` for a tsx version returns a small shell (`tsxShell`): the compiled js as inert JSON in `<script type="application/json">` (`<` escaped), then `<script src="canvas://kit/runtime.js">`. The kit URL is one exact string (`isKitUrl`), read from disk by main; ids can never address it. CSP for tsx (`TSX_CSP`): `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' canvas:; style-src 'unsafe-inline' canvas:; font-src canvas: data:; img-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'`. `unsafe-eval` is needed for the module evaluation; `canvas:` is needed for the kit script. No remote origins at all. The frame stays `sandbox="allow-scripts allow-downloads"` (opaque origin). HTML canvases keep `CANVAS_CSP` and their path untouched.

## State persistence
State is a JSON object per canvas id (collection `canvas_state`), so it survives new versions and is deleted with the canvas (`onRemove`, which also covers Bot delete and purge). `GET/PUT /api/canvases/:id/state`, capped at 64 KB (413). Frame and host talk by postMessage: runtime posts `{t:'canvas-ready'}`; host replies `{t:'canvas-state', state}`; runtime posts `{t:'canvas-set', key, value}` on change; host debounces (500 ms) a PUT of the merged object. `useCanvasHost` (renderer `lib/canvasState.ts`, used by DocCanvasView and CanvasCard) accepts only messages whose `event.source` is its own iframe and whose shape passes `parseCanvasMsg`. The runtime renders after the state arrives (or 600 ms without a host).

## Viewer
Badge stays "Canvas"; tsx canvases offer "Save .tsx" (the source). View source, history and restore work as before. The inline chat card and "Open in panel" are unchanged.

## Gaps
- The inline card and the panel showing the same canvas do not sync state live; each loads on mount, last write wins.
- Not exercised in a real Electron window here (no DOM library available); covered by server/desktop unit tests plus rendering a compiled module against the kit with react-dom/server.
- Unused imports are dropped by the TypeScript transform, so `import x from 'lodash'` with no use compiles (and never loads); a used one is rejected.
- Existing HTML canvases cannot be converted automatically; `canvas_create` no longer makes HTML canvases.
