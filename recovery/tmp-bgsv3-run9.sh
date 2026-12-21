#!/bin/sh
# BG-SV3 final: scoped unit tests from the worktree root, then the server typecheck
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3 || exit 1
export PORT=48719
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
pnpm test:scoped --no-e2e
echo "scoped exit $?"
pnpm -C packages/server exec tsc --noEmit -p tsconfig.json
echo "server tsc exit $?"
pnpm -C packages/protocol exec tsc --noEmit -p tsconfig.json
echo "protocol tsc exit $?"
