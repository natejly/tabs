#!/bin/sh
# BG-SV3 run 3: the owned server files again plus the golden (no update), then the server typecheck
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/server || exit 1
export PORT=48713
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
npx tsx --test --test-timeout=120000 \
  src/backgroundModel.test.ts src/canvas.test.ts src/files.test.ts src/hooks.test.ts src/google-hardening.test.ts \
  src/guide.test.ts src/packages-install.test.ts src/plugins/claude-code/migrate.test.ts src/plugins/claude-code/oneguide.test.ts \
  src/plugins/coreimports.test.ts src/rawctx.test.ts src/slots.test.ts src/toolrefs.test.ts src/v3.test.ts \
  src/webhooks.test.ts src/plugins/cli-chat/providers.test.ts src/plugins/computer/setup.test.ts src/snapshot.golden.test.ts \
  src/plugins/retrieval/index.test.ts src/plugins/memory/facts.test.ts
echo "tests exit $?"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3 || exit 1
pnpm -C packages/protocol exec tsc --noEmit -p tsconfig.json
echo "protocol tsc exit $?"
pnpm -C packages/server exec tsc --noEmit -p tsconfig.json
echo "server tsc exit $?"
