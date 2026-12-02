#!/usr/bin/env bash
# Runs the eval replay cases against the scripted fake model, then against a real model when an Anthropic key is set.
# Usage: scripts/evals-replay.sh [extra replay args, e.g. --model anthropic:claude-haiku-5-5]
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm --filter @boathouse/server eval:replay replay "$@"
if [ -n "${BOATHOUSE_EVAL_ANTHROPIC_KEY:-}${ANTHROPIC_API_KEY:-}" ]; then
  pnpm --filter @boathouse/server eval:replay replay --real "$@"
fi
