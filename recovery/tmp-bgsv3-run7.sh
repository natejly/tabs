#!/bin/sh
# BG-SV3 run 7: v3, golden and the new-plugin description users, then typecheck
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/server || exit 1
export PORT=48717
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
npx tsx --test --test-timeout=120000 src/v3.test.ts src/snapshot.golden.test.ts src/plugins/coreimports.test.ts src/webhooks.test.ts src/plugins/corefold.test.ts
echo "run7 tests exit $?"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3 || exit 1
pnpm -C packages/server exec tsc --noEmit -p tsconfig.json
echo "server tsc exit $?"
