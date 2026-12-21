# QA harness (from QA-PLAN.md section 2)

Worktree: /Users/natejly/Desktop/personal-agent/wt.noindex/qa-base (detached at origin/build; see baseline-1220/README.md for the SHA). Node 22 only.

Common setup:
    export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
    export TMPDIR=/Users/natejly/Desktop/personal-agent/wt.noindex/qa-tmp/<own-folder>
    export BOATHOUSE_NO_FOCUS=1
    L="env HEAVY_LOW=1 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh"   # low lane; add HEAVY_SLOTS=2 for Electron, 3 otherwise

Isolated server (what the e2e fixture does itself): `node --import tsx src/main.ts` in packages/server with PORT free in 48000-48989 (never 4000),
BOATHOUSE_DATA_ROOT=<mkdtemp under $TMPDIR>/data, BOATHOUSE_FAKE_PROVIDER=1, BOATHOUSE_FAKE_SCRIPT, BOATHOUSE_BROWSER_TEST_LOOPBACK=1.
Never use ~/.boathouse or ~/.grokbot-clone.

Build (once per SHA), in the worktree:
    $L HEAVY_SLOTS=3 pnpm install --frozen-lockfile        # i.e. env HEAVY_LOW=1 HEAVY_SLOTS=3 sh heavy.sh pnpm install --frozen-lockfile
    cd packages/desktop && node scripts/build-canvas-kit.mjs && HEAVY_LOW=1 HEAVY_SLOTS=3 sh heavy.sh ./node_modules/.bin/electron-vite build

Isolated Electron (Playwright launches it; fixture sets --user-data-dir, BOATHOUSE_NO_DAEMON=1, BOATHOUSE_E2E=1, fake Codex/Cursor, isolated CODEX_HOME/CLAUDE_CONFIG_DIR):
    cd packages/desktop && HEAVY_LOW=1 HEAVY_SLOTS=2 sh heavy.sh ./node_modules/.bin/playwright test -c e2e/playwright.config.ts --project large-dark --output "$TMPDIR/pw-<spec>" e2e/pr/<spec>.spec.ts
Projects: small-light, small-dark, large-light, large-dark, uireg-900x600, uireg-1920x1200, smoke.

Gotchas: a test count of 1 may mean the app never ran (read names + server log); fixture state is shared per worker; re-run a failure alone before calling it a regression;
scope chat selectors to the visible chat (keep-alive hidden chats); no pkill -f/killall; no screenshots except Playwright's own.
