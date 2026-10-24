#!/bin/sh
# Hourly overnight QA (12–6 AM ET). See docs/testing.md.
cd "$(dirname "$0")/.." || exit 1
exec node scripts/qa-hourly.mjs
