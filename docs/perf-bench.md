# Perf bench

`node scripts/perf-bench.mjs --runs 7 --bundle --label <name>` (add `--server-only` to skip Electron, `--json out.json` to save raw runs).

It starts its own server on port 4917 (override with `PERF_PORT`, never 4000) with a mktemp data dir, seeds 12 Bots (300 transcript entries each, two with 150 files), and launches the built desktop app with a fresh `--user-data-dir`. Build the app first: `cd packages/desktop && node scripts/build-canvas-kit.mjs && npx electron-vite build`.
`--bundle` times the esbuild bundle the packaged app runs (same options as `scripts/package.mjs`); without it the server runs through tsx (dev). `PERF_SERVER_BUNDLE=<file>` times a prebuilt bundle, which is how an older commit is compared.

Chat switch and file tree times are click to rendered, polled in the page. "First visit" has no cache and no hover; "after hover" waits 500 ms on the sidebar row first (prefetch).

## Results (branch fix/perf, 7 runs, median ms, packaged-style bundle, noisy shared Mac)

| metric | before | after |
|---|---|---|
| Server cold start, empty data (spawn to /health) | 930 | 347 |
| Server cold start, seeded data | 1060 | 356 |
| Renderer launch to rail visible | 1524 | 1291 |
| Renderer launch to first chat rendered | 1547 | 1371 |
| Chat switch, first visit | 291 | 77 |
| Chat switch, revisit (cached) | 249 | 49 |
| Chat switch, after hover | 94 | 39 |
| Files page, open Bot (first) | 26 | 24 |
| Files page, open after leaving the page | 14 | 2 |
| Bot panel Library tab (first) | 19 | 12 |
| Bot panel Library tab (revisit) | 12 | 3 |

The server rows swing with machine load: the before and after runs were not interleaved. An interleaved A/B of the two bundles (9 runs each, same loaded machine) gave medians of 887 vs 775 ms (empty) and 1105 vs 855 ms (seeded); minimums were equal (about 575 and 650 ms). Treat the server boot gain as roughly 100 to 250 ms on a seeded dir, not 600 ms.

Dev (tsx) server, before the change, 5 runs: 4460 ms empty, 3097 ms seeded. tsx transpiles every module on boot, so dev start is dominated by that, and not changed here beyond mammoth/unpdf/xlsx no longer loading at boot (about 0.5 s of the tsx profile).

The local Files tree is fast either way (tens of ms, loopback and a small tree); the cache matters when the server is busy or remote (the e2e spec stalls the refetch for 4 s and the tree still draws at once).
