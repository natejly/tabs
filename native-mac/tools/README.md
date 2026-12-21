# Native-Mac screenshot tools

Real window captures of one isolated Tabs app, for before/after review. Needs Node 22 (`nvm` v22.23.5) and macOS with Screen Recording allowed for the terminal running it (the capture is `screencapture -x -o -l <CGWindowID>` of the app's own window only).

## Re-run for "after" shots

```sh
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
WT=<worktree>            # a checkout with pnpm install done
PORT=46110               # 46100-46149, never 4000
OUT=<output folder>      # e.g. .../native-mac/shots/after
T=$(mktemp -d "${TMPDIR}nm-capture-XXXXXX")   # the folder holding --data-root MUST be named nm-capture-*; the script deletes it at the end (NM_KEEP=1 keeps it)
HEAVY_SLOTS=4 sh audit-1219/tools/heavy.sh sh native-mac/tools/build.sh "$WT"      # builds packages/desktop/out (the repo's own `pnpm build`, no repairs since NM-0)
HEAVY_SLOTS=4 sh audit-1219/tools/heavy.sh node native-mac/tools/capture.mjs \
  --worktree "$WT" --port $PORT --data-root "$T/data" --out "$OUT" [--site-port 46160] [--variants glass-light,glass-dark,solid-light,solid-dark] [--only id,id]
node native-mac/tools/make-index.mjs "$OUT" after      # writes $OUT/INDEX.md from $OUT/manifest.jsonl
```

The four parameters are `--worktree`, `--port`, `--data-root` and `--out`. Run time is about 30 minutes for all variants; use `--only` and `--variants` for a package's own surfaces. File names are `<surface>__<variant>.png` and are the same as the before set, so before and after pair by name.

## What it does

- Starts its own server (fake provider, BOATHOUSE_FAKE_SCRIPT, fake codex) on PORT and Electron with `--user-data-dir` and `BOATHOUSE_DATA_ROOT` under the nm-capture-* folder, `BOATHOUSE_NO_FOCUS=1`, `BOATHOUSE_E2E_VIBRANCY_ACTIVE=1`. Before capturing it checks with lsof and the page's resource list that the app talks to its own port and never to :4000, and refuses to continue otherwise. Only its own PIDs are killed.
- Seeds six Bots (Atlas, Juniper, Pixel, Marlowe, Quill, Blank), a crew, an Atlas transcript (long markdown with headings/table/code, tool card, attachment chip, error card, waiting approval), a throwaway git repo with three changed files and a fake-codex coding session, and a static site on --site-port (default PORT+60) for the browser tabs.
- Main surfaces are shot at 1600x1000 in every variant; the rest in glass-light and glass-dark; 900x600 shots for chat, browser and Settings General.
- Window is never focused (so no focused shot, grey traffic lights).
- Surfaces whose reach step fails are recorded as unreachable in manifest.jsonl (never faked); a page screenshot of the failure goes to `$OUT/_failed/`.

## Files

- `capture.mjs` the capture script. `build.sh` builds the desktop app. `make-index.mjs` builds INDEX.md.

## Flags (NM-066)

`node capture.mjs --help` prints them. Besides `--worktree --port --data-root --out --site-port --variants --only --append --label`:
`--force-key=true|false` (sets `html[data-force-key]`; each manifest entry records `forceKey`), `--hover <selector> [--hover-ms 1100]`, `--first-frame`, `--system-appearance light|dark` (spike), `--selection-probe`, `--idle-probe`, `--menu-dump` (menu.json), `--reduce-transparency`, `--increase-contrast`, `--appkit-sizes` (appkit-sizes.txt; `--only appkit-sizes` runs nothing else), `--check-errors` (exit 3 on an error boundary or React error; every manifest entry has `errorBoundary` and `reactErrors`). Ports may also be 49000-49099. Guard tests: `packages/desktop/src/test/native-mac-guards.test.ts` (`UPDATE_NM_GUARDS=1` lowers baselines).
