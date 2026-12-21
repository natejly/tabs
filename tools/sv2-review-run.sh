#!/bin/sh
# BG-SV2 review 1 runner: run the 15 files under one setup. Args: label tmpdir [fake]
export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH"
L=$1
T=$2
mkdir -p "$T"
cd /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv2/packages/server || exit 1
export TMPDIR="$T"
export BOATHOUSE_DATA_ROOT="$(mktemp -d "$T/data.XXXXXX")"
export PORT=48611
if [ "$3" = fake ]; then export BOATHOUSE_FAKE_PROVIDER=1; fi
HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh npx tsx --test --test-timeout=120000 \
  src/gatecore.test.ts src/google.test.ts src/imessage.test.ts src/ownergate.test.ts src/approvaltable.test.ts \
  src/plugins/claude-code/browsermcp.test.ts src/plugins/computer/present.test.ts src/plugins/contract.test.ts \
  src/plugins/crew/authority.test.ts src/plugins/crew/room.routine-label.test.ts src/plugins/cursor-engine/cursor.test.ts \
  src/plugins/librarybackup/librarybackup.test.ts src/plugins/mcp/stdio.test.ts src/plugins/memory/facts.test.ts \
  src/plugins/watches/watches.test.ts > "/private/tmp/sv2rev-$L.log" 2>&1
echo "exit $?" >> "/private/tmp/sv2rev-$L.log"
