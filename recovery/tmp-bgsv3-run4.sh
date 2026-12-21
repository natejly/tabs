#!/bin/sh
# BG-SV3 run 4: v3 again, then the scoped unit tests from the worktree root
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/server || exit 1
export PORT=48714
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
npx tsx --test --test-timeout=120000 src/v3.test.ts
echo "v3 exit $?"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3 || exit 1
pnpm test:scoped --no-e2e
echo "scoped exit $?"
