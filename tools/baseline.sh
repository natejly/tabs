#!/bin/sh
# Health run of a Tabs worktree: install, typecheck, unit tests, smoke, then one e2e project.
# usage: baseline.sh <worktree> <outdir> [e2e-project|none]
# Each step logs to <outdir>/<step>.log; <outdir>/steps.log has one start/exit line per step.
WT="$1"; OUT="$2"; PROJECT="${3:-large-dark}"
mkdir -p "$OUT" && cd "$WT" || exit 2
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
export BOATHOUSE_NO_FOCUS=1

step() {
  n="$1"; shift
  echo "$(date +%H:%M:%S) start $n" >> "$OUT/steps.log"
  nice -n 10 "$@" > "$OUT/$n.log" 2>&1; rc=$?
  echo "$(date +%H:%M:%S) exit=$rc $n" >> "$OUT/steps.log"
  return $rc
}

git rev-parse HEAD > "$OUT/commit.txt"
step install pnpm install --frozen-lockfile || exit 1
step typecheck pnpm typecheck
for p in protocol daemon desktop server; do step "test-$p" pnpm --filter "@boathouse/$p" test; done
step smoke pnpm smoke
if [ "$PROJECT" != none ]; then
  export PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT/e2e-$PROJECT.json"
  # smoke already built the app; run playwright directly so the reporter flag is not eaten by pnpm
  step "e2e-$PROJECT" sh -c 'cd packages/desktop && exec ./node_modules/.bin/playwright test -c e2e/playwright.config.ts --project "$0" --reporter=list,json' "$PROJECT"
fi
echo "$(date +%H:%M:%S) done" >> "$OUT/steps.log"
