# ui-coding-stage verified (wt-graph fcaede318)
Confirmed: 01 (medium), 02 (medium), 03 (medium), 04 (medium), 05 (low), 06 (medium), 07 (low), 08 (low), 09 (low), 11 (low), 12 (low), 13 (low), 14 (low), 15 (low).
Uncertain: 10 (needs a test with a send route that exceeds the 30 s timeout while the server accepts).
Refuted: none.
Notes
- 01: CodeDiff View/TurnPane keys only change on commit/undo rev; no code:update listener in CodeDiff.tsx. Same for Viewer 'diff:' items.
- 02: git.ts withPatches slices at 200 KB with no flag; client parsePatch cut flag only covers >2000 lines.
- 03: gitCommit re-reads view; server seen check (routes.git.ts:348) compares against that same fresh list, so it never fires.
- 04: Stage window handler is capture, preventDefault on unsplit; CodeSessionTab handler bails on defaultPrevented. Composer's React onKeyDown still interrupts, so Esc in the composer does both.
- 05: no memo in CodeSessionTab/Transcript; perf impact unmeasured.
- 06: effect returns undefined, interval never cleared except when plugin off; .catch(() => []) then JSON compare replaces list with empty.
- 07: only bites when the first load's crews fetch fails and persisted items belong to crews; keep uses reducer close, skipping the dirty confirm.
- 12: only open files render bodies (default <=3 open); Expand all is the trigger.
Spot-checks of "sound": Files save version check holds (worktreefiles.writeFile sha compare, remote sessions refused 409 in wt()). "Dirty items confirm through closeItem" holds except the Stage keep path (07).
No new verifier findings.
