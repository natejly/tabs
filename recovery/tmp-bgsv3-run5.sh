#!/bin/sh
# BG-SV3 run 5: v3, then the full server unit suite (http.ts changed)
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/server || exit 1
export PORT=48715
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
npx tsx --test --test-timeout=120000 src/v3.test.ts
echo "v3 exit $?"
npx tsx --test --test-timeout=120000 src/*.test.ts src/*/*.test.ts src/plugins/*/*.test.ts
echo "full exit $?"
