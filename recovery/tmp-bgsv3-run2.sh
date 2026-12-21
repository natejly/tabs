#!/bin/sh
# BG-SV3 run 2: the daemon mesh test alone, then the golden regeneration
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/daemon || exit 1
npx tsx --test --test-timeout=120000 src/mesh.test.ts
echo "mesh exit $?"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/server || exit 1
export PORT=48712
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
UPDATE_GOLDEN=1 npx tsx --test --test-timeout=120000 src/snapshot.golden.test.ts
echo "golden exit $?"
