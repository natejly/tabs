#!/usr/bin/env bash
# Runs the eval replay cases against the scripted fake model, then against a real model when an Anthropic key is set.
# Usage: scripts/evals-replay.sh [extra replay args, e.g. --model anthropic:claude-haiku-5-5]
set -euo pipefail
export TABS_EVAL_ANTHROPIC_KEY="${TABS_EVAL_ANTHROPIC_KEY:-${BOATHOUSE_EVAL_ANTHROPIC_KEY:-}}" # name before the rename
cd "$(dirname "$0")/.."
pnpm --filter @tabs/server eval:replay replay "$@"
if [ -n "${TABS_EVAL_ANTHROPIC_KEY:-}${ANTHROPIC_API_KEY:-}" ]; then
  pnpm --filter @tabs/server eval:replay replay --real "$@"
fi
