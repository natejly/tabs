#!/bin/sh
# BG-SV3 run: the server test files owned by this package (not a corpus; just a file list)
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/server || exit 1
export PORT=48711
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
exec npx tsx --test --test-timeout=120000 \
  src/backgroundModel.test.ts src/canvas.test.ts src/files.test.ts src/hooks.test.ts src/google-hardening.test.ts \
  src/guide.test.ts src/packages-install.test.ts src/plugins/claude-code/migrate.test.ts src/plugins/claude-code/oneguide.test.ts \
  src/plugins/coreimports.test.ts src/rawctx.test.ts src/slots.test.ts src/toolrefs.test.ts src/v3.test.ts \
  src/webhooks.test.ts src/plugins/cli-chat/providers.test.ts src/plugins/computer/setup.test.ts
