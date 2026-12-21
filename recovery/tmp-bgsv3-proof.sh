#!/bin/sh
# BG-SV3 proof run: the owned tests against the parent's source files (must fail)
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/server || exit 1
export PORT=48718
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
npx tsx --test --test-timeout=120000 src/rawctx.test.ts src/guide.test.ts src/plugins/coreimports.test.ts src/plugins/cli-chat/providers.test.ts src/webhooks.test.ts src/v3.test.ts
echo "proof exit $?"
