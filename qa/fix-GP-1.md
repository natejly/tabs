# GP-1: the coding scope hook

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/gp-1, branch feat/gp-1-coding-scope, cut from origin/build 2548415c6. Design: audit-1219/design/general-purpose.md, "GP-1" and sections 3.2 and 3.3 (as revised after the check). Paths below are under packages/desktop/src (R = renderer/src, D = main).

## Scope
One generic way for a tab kind to declare which family it belongs to, and the macOS menu made state-driven for the coding items. Nothing a key or menu item does changes. Not in scope: server gate (GP-3), footer and new-tab rows (GP-5, GP-4), Stage.tsx:300 (stays as is).

## Findings

| id | status | file:line | plan |
|---|---|---|---|
| 1. `TabKind` has no scope | confirmed | R/lib/tabKinds.ts:26-35 (`TabKind`, no `scope`) | Commit 1: add `scope?: string \| ((tab: StageItem) => string \| undefined)`; new R/lib/tabScope.ts with `scopeOf(item)`, `frontScope(stage)`, `useFrontScope()`. No coding names in either file. |
| 2. Four different hand checks | confirmed, all four still present | (a) R/components/Stage.tsx:300 `['code','codeview'].includes(kind)` for the ⌘⇧J guard; (b) R/plugins/claude-code/palette.ts:38 `cur?.kind !== 'code'` then `cur.ref` is the session id; (c) R/lib/menuState.ts:11 `item.kind === 'code' ? 'thread' : 'tab'`; (d) R/plugins/claude-code/sessions/actions.ts:16 `currentSessionId` | Session-id questions (b, c, d) stay exact `kind === 'code'` through one helper `frontSessionId()` in the claude-code plugin; (a) is not moved. Only page-level rows use `frontScope()`. See Decisions 1 and 2. |
| 3. "Coding Actions" not state-driven | confirmed | D/main/appMenu.ts:60 (`CODING` ids), :169 (submenu built with `cmd()`), and `menuPatches` (:32-44) patches no CODING id; the chords act only in a session (R/plugins/claude-code/sessions/SessionKeys.tsx:53-55 via `currentSessionId()`) | Commit 2: new flag patches for the CODING ids from `sessionFront`; PR-page items from `scope`. |
| 4. `MenuState` has no scope | confirmed | D/main/appMenu.ts:13-14 (`MenuState`, `MENU_STATE0`), `parseMenuState` :16-24 (FLAGS list plus enum branches) | Add `scope: string` (empty string is none) and `sessionFront: boolean`; `MENU_STATE0` = `scope: ''`, `sessionFront: false`; `parseMenuState` accepts a string scope (length-capped, charset `[a-z0-9-]`) and rejects other types. |

Registrations, all confirmed to exist at these lines (commit 2): `code` and `codeview` at R/plugins/claude-code/tab/kind.tsx:41,43; `pulls` at R/plugins/pulls/PullsTab.tsx:152; `issues` and `issue` at R/plugins/issues/IssuesTab.tsx:110,119; `pane` at R/components/tabKinds.tsx:122 as a function `ref === 'Sessions' ? 'coding' : undefined`. `terminal` (kind.tsx:42) stays unscoped.

New find (not in the design): two more hand checks of the `code`/`codeview` shape sit in Stage.tsx, the ⌘D and ⌘⌥B bookmark guards (lines 292-293, `/^code(view)?$/`). They are the same predicate as ⌘⇧J, not a coding-page scope question. Left alone, like :300, so no key changes. Record them in the test that pins old answers.

## Decisions (made here, from DECISIONS.md and the design)
1. `menuState.ts` is core and already names `code` for `closeTarget`. It cannot import from the plugin. So `menuStateOf` computes `closeTarget` and `sessionFront` from one small exported predicate that lives in R/lib (`isSessionItem(item)`, `kind === 'code'`) and the claude-code `frontSessionId()` / `currentSessionId` use the same predicate, so there is one place that says "a session tab". This is a session-id question, not a scope; the "coding name in tabKinds.ts or tabScope.ts" blocker is respected (the predicate sits in menuState.ts's neighbour, not those two files). If review prefers, the claude-code plugin can register the predicate; the answers are identical.
2. `frontSessionId()` keeps today's answers exactly: `ref` for any `code` item, including `term:` refs (palette.ts and `currentSessionId` read it today for those too).
3. `scope` in the menu state is the string value, so a future family needs no change in main; the PR-page CODING items (Copy PR Link, Copy PR Number) enable by `scope === 'coding'`, the rest of the submenu by `sessionFront`. Open in Editor, Switch Workspace Mode, New Worktree Thread, Previous/Next Provider all need a session (SessionKeys.tsx:53), so they use `sessionFront`. Copy PR Link and Copy PR Number are also in SessionKeys' session-only list, so they too need `sessionFront` today; they are enabled by `sessionFront` only and the PR-page rule is added only if a PR page handles those chords (it does not at this base). Result: all seven CODING items key on `sessionFront`; `scope` is carried and tested so GP-4/GP-5 can use it. **Corrected in Round 2: wrong for Switch Workspace Mode, see Round 2.**
4. No new chord; nothing added to appChords.ts.

## Tests planned
Unit (node test, desktop `src/test`):
- `tabScope.test.ts` (new): fake kinds registered through `registerTabKind`: string scope, function scope (returns a value for one ref and undefined for another), unregistered kind, kind with no scope; `frontScope` on a stage with no current item and with `shown` false.
- `menuState.test.ts` (new or extend): `menuStateOf` for a `code` item, `codeview`, `pulls`, `issues`, `issue`, pane Sessions, pane Details, web, `terminal`, no item. Assert `scope`, `sessionFront`, `closeTarget` for each.
- A pin test "former checks keep their answers": for each kind above, the ⌘⇧J guard list (`code`, `codeview` only), the palette session id (`frontSessionId`), `closeTarget`, `currentSessionId` equal a table of the old answers (written from current behaviour before the change; it must pass before and after).
- `appMenu.test.ts` (extend): `parseMenuState` accepts `scope: 'coding'`, drops a number, an object, an over-long or odd-charset string; `menuPatches(MENU_STATE0)` greys every CODING id; with `sessionFront: true` enables them; `scope: 'coding'` alone with `sessionFront: false` leaves them grey. Submenu ids exist in the built template (`buildAppMenu`) so a patch can find them (the CODING items need ids if `cmd()` does not give them one; check at build).
E2e `packages/desktop/e2e/pr/feat-gp-1-coding-scope.spec.ts`: menu read through `env.app.evaluate(({ Menu }) => ...)` (the seam used in e2e/pr/fix-linux-hide-menubar.spec.ts and fix-browser-compat.spec.ts:676). Fixture for the session: the real server with the fake SDK, as in e2e/pr/fix-coding-friction-r2.spec.ts (`mkRepo`, POST /api/claude-code/repos, POST /api/claude-code/sessions; BOATHOUSE_FAKE_PROVIDER). Steps: Bot chat in front, Go > Coding Actions items disabled; open the session tab, enabled; web tab in front, ⌘⇧J opens Downloads; coding tab in front, ⌘⇧J does not.
Prove each new test fails without the fix per pkg-common (commit, checkout parent for the source files, run, restore).
Baselines to record first: prompt-budget test and desktop locale-parity test already fail on origin/build; pass on no new failure. New strings: none expected (labels already `msg()`).

## Risks
- The renderer sends menu state every second; adding two fields must not change the JSON when nothing changes (it is compared as a string; fine).
- A stale `MENU_STATE0` would leave CODING grey until the first state; intended, tested.
- Menu items that are `registerAccelerator: false` and disabled: confirm a disabled menu item does not swallow the chord (the renderer owns the keys, so a replayed chord from the menu is the only path; a greyed item cannot be clicked, key handling is unaffected). Verify in e2e that ⌘⌥E style session chords still work in a session.
- Overlap: appMenu.ts with KB-1 and I18N, different lines; merge build before review.
- Blocking in review: a coding name in tabKinds.ts or tabScope.ts; any changed key; a chord outside appChords.ts; a second place deciding "coding tab".

## Owner calls
None.

## Round 1
Commits: 6dfe21dfa (generic hook), 5966bca69 (scope on kinds, menu), plus the e2e/spec commit after it.

Changed (packages/desktop/src):
- renderer/src/lib/tabKinds.ts: `TabKind.scope`. New renderer/src/lib/tabScope.ts: `scopeOf`, `frontScope`, `useFrontScope` (no coding names in either).
- renderer/src/lib/sessionItem.ts (new): `isSessionItem`, the one "a session tab" predicate. plugins/claude-code/sessions/front.ts (new): `frontSessionId()`; `currentSessionId` is now an alias of it; palette.ts uses it.
- lib/menuState.ts: sends `scope` and `sessionFront`; `closeTarget` uses `isSessionItem`.
- main/appMenu.ts: `MenuState.scope/sessionFront`, `MENU_STATE0`, `parseMenuState` (scope: string, max 32, [a-z0-9-]), `CODING_IDS`, flag patches for the seven Coding Actions items from `sessionFront`.
- Scope 'coding' on code, codeview (kind.tsx), pulls, issues, issue, pane (function: Sessions only, components/tabKinds.tsx). terminal untouched.

Tests: src/test/tabScope.test.ts, src/test/menuState.test.ts (old answers pinned per kind: closeTarget, Stage guard regex, frontSessionId; new scope and sessionFront), appMenu.test.ts (two new tests), e2e/pr/feat-gp-1-coding-scope.spec.ts.
Proof: with appMenu.ts and menuState.ts checked out from parent 2548415c6, menuState.test.ts + appMenu.test.ts give 20 tests, 6 pass, 14 fail; restored afterwards. With the fix, tabScope+menuState+appMenu: 22 pass, 0 fail.

Decisions: `sessionFront` reads the current item whether or not the Stage is shown, because SessionKeys' chords do (currentSessionId ignores `shown`); the menu now matches what the keys do. All seven items key on `sessionFront` (decision 3); `scope` is carried for GP-4/GP-5. Stage.tsx guards (:292-293, :300) untouched; their regex is pinned in menuState.test.ts.
Left out: the e2e does not re-test the web-tab Cmd+Shift+J steps (no key changed, guard untouched).

## Round 2
Review item (blocking): Switch Workspace Mode was greyed in the Sessions pane, where the start box handles the chord.

Fixed in main/appMenu.ts: each Coding Actions item now has its own enable condition. `chord.wsmode` is enabled by `scope === 'coding'` (new `SCOPE_ONLY` list). Open in Editor, Copy PR Link, Copy PR Number and New Worktree Thread stay on `sessionFront` (SessionKeys). Previous and Next Provider stay on `sessionFront`: the picker that handles them is plugins/claude-code/tab/ModelPicker.tsx, reached only from the session's ModelChip; the start box has no such picker.

Decision 3 is corrected: six items key on `sessionFront`, Switch Workspace Mode keys on the coding scope.

Test: appMenu.test.ts "Coding Actions items: session items follow sessionFront, Switch Workspace Mode follows the coding scope" pins: scope coding with sessionFront false enables only wsmode; scope other enables none; sessionFront alone enables all but wsmode; both enable all. Proof: with appMenu.ts from 7587faa53, appMenu.test.ts gives 8 tests, 7 pass, 1 fail; restored, git status clean.
