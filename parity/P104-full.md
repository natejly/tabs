# P104 Subagent child-thread tabs and click-through (full pass)

Rows built: providers-50, providers-51. Rows left out: none.

- providers-50 (read-only child threads): a subagent now has its own read-only tab (`sub:<session>:<toolId>`, a `codeview` beside the session). It shows the task prompt, model, every step and the result, built from the session log by `buildTimeline` + `findAgent` (folds, groups, nested agents). Provider-native subagents (Claude, Codex, Grok, ACP) already map to the same agent cards; the tab reads them the same way. No composer: message the parent.
- providers-51 (following subagents): clicking a subagent card opens its tab; Cmd/Ctrl-click or middle-click expands it in place. A long list of subagents in a group shows "Show N more / Show less". The "N agents running" pill now opens a list of running agents (pick one to open its tab) plus "Show in transcript" (the old scroll behaviour).
- Setting added: Settings > Chat > "Opening subagents" (`subagentClick`: `tab` default, `main`), in the registry with server validation.
- e2e specs that expanded a card by plain click now use Cmd/Ctrl-click (feat-subagent-model-label, feat-cc-subagent-group, feat-t3-style-transcript). Not run (QA skip).
- Tests: src/test/subagentTab.test.ts (ref round-trip, findAgent).
- QA later: click/modifier-click/middle-click on a card and on a group child; pill menu; tab title and close; live agent updating while the tab is open; Codex/Grok sessions; Settings row.
- Pre-existing failures not mine: ModelSelect.tsx(45) and cli-chat/client.test.ts typecheck; settings-registry.test (tools.share page, 187 count).
