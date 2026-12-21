# MA-4 handoff (spec round, feat/ma-4-tool-caps, 343c5440d = origin/feat/ma-3-caps head)

## State
- Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/ma-4 created from origin/feat/ma-3-caps (MA-3 not on build yet; build was 64e5c75a4). Clean, no product code changed.
- pnpm install --frozen-lockfile was queued through heavy.sh (log /private/tmp/ma4-install.log); check it finished before running tests.
- Spec: audit-1219/qa/fix-MA-4.md (8 findings, tests, risks, decisions).

## Key locations (verified at 343c5440d)
- S/snapshot.ts: buildSnapshot :153; `shown` :172; `forProvider(o.provider ?? 'anthropic')` :164; toolSearch default :195.
- S/tools/types.ts: `when` :133, `attach` :94 (add `requires`, `can`).
- S/loop.ts: owner-image notice :1313-1317 (NO_IMAGES_NOTICE :53); tool `attach` callback :2167; snapshot callers :1097, :2173.
- S/context.ts:68 and S/plugins/ctxpanel/system.ts:13 build the same snapshot (test they agree).
- Image tools: boathouse-browser/tool.ts:536; computer/tools.ts:105-111; files/attread.ts:64,81; genui/htmlpreview.ts:80; devicepanel/tools.ts:30; mac/tools.ts:164; genui/deck/tools.ts:145; computer/desktop.ts:277.
- MCP: plugins/mcp/servers.ts resultText :454, model call :492.
- Web: plugins/web/index.ts forProvider :58-62, context :64-70. Design's "dead anthropic branch" is wrong: SERVER_TOOLS is live via ownSearch.serverTools.
- computer already gates by offersScreen (computer/index.ts:69-83, from BC-1/MA-3).

## Commands
- Tests: see "Test commands" in the spec. Server test script uses tsx --test --test-timeout=120000. Run tsx from packages/server with ./node_modules/.bin/tsx.

## Pitfalls
- MA-3 notes: zsh does not word-split a var holding "env X=1 sh heavy.sh"; export HEAVY_SLOTS then run sh. heavy.sh queues 10-20 min per job.
- Fix order: (1) generic notice hook commit, (2) requires + tools:false filter + ToolCtx.can, (3) plugin declarations, (4) MCP images, (5) web hint. Land in sequence with BC-5.
- Open check at build time: how the desktop shows plugin health or a computed settings hint (spec MA-4-7 fallback is a once-per-chat notice).
