#!/bin/sh
# BG-SV3 run 6: v3 and the files that showed failures in the full run, alone
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3/packages/server || exit 1
export PORT=48716
export BOATHOUSE_DATA_ROOT="$(mktemp -d)"
npx tsx --test --test-timeout=120000 src/v3.test.ts src/plugins/claude-code/routes.git.test.ts src/plugins/claude-code/runner.test.ts src/plugins/claude-code/shipself.test.ts src/plugins/codex-cli/codex.test.ts src/plugins/crew/room.test.ts src/plugins/missions/missions.test.ts src/plugins/python/python.test.ts src/proactive.test.ts src/skipnocards.test.ts
echo "run6 exit $?"
