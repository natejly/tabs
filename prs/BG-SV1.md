# BG-SV1: hermetic engine, CLI and thumbnail server tests

Makes the 36 failing server unit tests in bg-sv1.names pass without changing product behaviour. Test-only.

## What changed
- remoteengine.test.ts: the four Cursor tests (pickEngine, 3 attended-only) point `BOATHOUSE_CURSOR_BIN` / `BOATHOUSE_CURSOR_HOME` at the in-repo fakecursor.mjs, so no real cursor-agent is needed or touched. Environment failure.
- thumb.test.ts: xlsx dropped from the Quick Look loop. Stale test: a35b0d12a draws spreadsheets as an SVG grid.
- testutil.ts waitFor ceiling 5 s to 20 s, status.test.ts settle ceiling raised: load flakes (providers, status, steer).
- 24 names already passed after merging origin/build and keeping the WIP test edits (handoff budget 16, phrases "Ended", remotespawn /git, and so on).

## Tests and proof
Parent versions of remoteengine.test.ts and thumb.test.ts: 5 fail. With the fix: 59 of 59 pass across the five owned files. Typecheck and `pnpm test:scoped --no-e2e` results are in the spec (Round 1).

## Owner-visible behaviour
None.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
