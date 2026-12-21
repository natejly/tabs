#!/bin/sh
# usage: build.sh <worktree>   Builds packages/desktop/out exactly as the repo's own `build` script does (heavy.sh limited).
# No in-memory repairs: since NM-0 (NM-052) origin/build builds as committed. If this fails, the tree is broken: fix the source.
set -e
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
WT="$1"; D="$WT/packages/desktop"; HEAVY="$(cd "$(dirname "$0")/../.." && pwd)/tools/heavy.sh"
rm -f "$D/electron.vite.nm.config.ts" # left behind by the old repairing build.sh
cd "$D"
HEAVY_SLOTS=${HEAVY_SLOTS:-4} sh "$HEAVY" pnpm build
echo "build.sh: no repairs needed (repo build script, unmodified sources)"
