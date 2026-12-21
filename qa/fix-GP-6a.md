# GP-6a: coding entry points stay quiet until coding is in use

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/gp-6a, branch feat/gp-6a-quiet-coding, cut from origin/feat/gp-2-general-default (bbb28d9a6). That branch already holds GP-1 (merged build, 3974af2a8) and QF-J (in build), and is stacked on QF-E2 (not yet in build). If GP-2 or QF-E2 moves, merge origin/feat/gp-2-general-default (then origin/build) again before review. Design: audit-1219/design/general-purpose.md, "GP-6" and sections 2.2, 3.2, 3.3. Paths below are under packages/desktop/src/renderer/src (R), packages/server/src (S) and packages/protocol/src (P). Line numbers are from this branch. Handoff note: audit-1219/handoff/GP-6a.md.

## Scope
The New tab and the `/c` slash entry show their coding rows only when coding is in use; ⌘K gets one always-on "Start a coding session…" row; the two ad hoc per-Bot plugin checks become one `botHas` helper. `AppRow` carries the generic `optIn` flag for GP-6b. Not in scope (GP-6b): Bot editor fields, Computer pane, onboarding filter, the "Make Tabby general" toast. Not changed: ⌘T, ⌘N, ⌘⇧C (Stage.tsx:305 keeps `codeOn` and works on a fresh root), the Coding pane, the New tab Terminal row.

## Findings

| id | status | file:line | plan |
|---|---|---|---|
| 1. New tab shows "Start a coding task…", "Start coding session" and `/c`, `/code`, `/coding` to every Bot | confirmed | R/lib/openBox.ts:96 (`codeStarter`), :100 (`codeRow`), :161 (`src.coding === false ? [] : [codeStarter()]`), :201 (`/c` row needs `src.coding`), :212 (aliases), :241 (`src.coding ? [codeRow()]`). `coding` is built at R/components/NewTabPage.tsx:118-119 and R/components/OpenBox.tsx:96-97 as `useDesktopPlugins().enabled.includes('coding') && !selectedCrew && owner?.kind === 'bot'`; both feed `tabModel`/`boxModel`. Pure model code already honours `coding: false` (tests at src/test/openBox.test.ts:102, 219-221, 273). | No change to openBox.ts logic. Both pages compute `coding = codingOn && inUse && isBot && !crew`, with `inUse` from `useCodingInUse()` (finding 6). `/c` then falls through to a normal search (openBox.ts:201 returns no row; test 273 already pins that). The stars group (`sessions: coding ? pinnedSessions : []`, NewTabPage.tsx:125) follows the same flag: a pinned session is "in use" anyway. |
| 2. `NewTabPage` and `OpenBox` each hand-check the Bot's plugin list | confirmed | R/components/NewTabPage.tsx:81 `(!owner.plugins \|\| owner.plugins.includes('computer'))`; R/components/OpenBox.tsx:69 same with `!selectedCrew`. No R/lib/botPlugins.ts exists. | New R/lib/botPlugins.ts: `botHas(agent, id, whenUnset = false)`: the stored list when the Bot has one, else `whenUnset`. The two computer checks call `botHas(owner, 'computer', true)` (an unset list is the legacy list, which holds computer, so behaviour is identical). Unset means "legacy" and legacy has no `claude-code`, so `useCodingInUse` calls it with the default false. Server LEGACY_PLUGINS (S/plugins/builtin.ts:90) stays server-only; no copy in the renderer. |
| 3. Ad hoc `useDesktopPlugins().enabled.includes('coding')` is written twice | confirmed | NewTabPage.tsx:118, OpenBox.tsx:96. | Both read `useCodingRows(owner, crew)` (decision 2) so the rule lives once. |
| 4. Palette has "New session in …" rows but no plain "start coding" row | confirmed | R/plugins/claude-code/palette.ts:30-36: rows only per project, plus "New session without a project"; when `codeApi.config()` fails the function returns `[]`. | Add `cc-start` "Start a coding session…" (keywords `coding code session start task new`) as the first row, always present when `cfg` loaded. `run` opens the Coding pane start box for the open Bot, the same way ⌘⇧C does (`select(bot)`, `navigate('chat')`, `requestCodeComposer(bot)`; no repo preselected). Uses `env.agentId ?? env.homeBotId`; with no Bot, toast "Add a Bot first" as `startIn` does. Shares one helper with `startIn` so there is one path. |
| 5. `useCodingInUse()` does not exist | confirmed | none | New hook in the claude-code desktop plugin: R/plugins/claude-code/inUse.ts (pure `codingInUse({ repos, sessions, bots })`) and the hook in the same file. Three triggers, any one: (a) `codeApi.config().repos.length > 0`; (b) `codeApi.sessions()` returns any session (settled and pinned included: the list route is the whole list, confirm the route's default filter when writing the test); (c) any non-archived Bot with `botHas(bot, 'claude-code')` (`useApp().agents`). Cheap: (c) is a render-time read; (a) and (b) fetch once on mount and on `codeStore` summary changes, with a module-level cache of 10 s so ⌘T twice does not refetch. While the first fetch is out the answer is `false` (rows appear a beat later, no flash of rows that then vanish). A failed fetch counts as "not in use" for (a) and (b). |
| 6. Existing owner keeps their rows | decision | the owner's stored main Bot holds `claude-code` (GP-2 touches no stored Bot), so trigger (c) is true and nothing changes for them until GP-6b's toast is accepted. After that, they still see the rows if they have a project or a session. | None; a test pins "a Bot with the six keeps the rows". |
| 7. `AppRow` does not carry `optIn` | confirmed | P/index.ts:3001 `AppRow` has no `optIn`; S/apps.ts:40 `row()` builds `defaultOn` only. GP-2's spec says GP-6a adds it. `connectableApps` (R/components/onboarding/appsList.ts:5) lets `r.app === true && state === 'ready'` through, so the Claude Code card can appear in onboarding step 4: that is GP-6b's filter and uses this flag. | `AppRow.optIn?: boolean` in P/index.ts, set in S/apps.ts `row()` as `...(m.optIn ? { optIn: true } : {})`. Add it in the same spread that sets `defaultOn`, and in `coreIncludes` entries only if a GP-6b test needs it (none now). Generic, named for no family. |
| 8. e2e fixtures click the coding rows on a fresh root | confirmed, will break | e2e/stage.ts:36 (`openCodingPanel` clicks `ntp-start-coding`), e2e/pr/feat-sessions-tab-composer.spec.ts:87, feat-openbox-groups.spec.ts:145,203, feat-full-edge-hover-zone.spec.ts:38, perf-instant-start-coding.spec.ts:28-29, feat-toolbar-v2.spec.ts:149, feat-details-as-tab.spec.ts:144, chore-archive-voice.spec.ts:67, feat-coding-tab-polish.spec.ts:47-50, feat-newtab-slash.spec.ts:32-33,53, fix-coding-open-folder.spec.ts:55, fix-newtab-tabgroups-drop.spec.ts:45-67. A fresh Bot no longer has `claude-code` (GP-2), so these have no coding row. | One helper in e2e/stage.ts, `markCodingInUse(env)`: add a project through the real route (`POST /api/claude-code/repos` on a throwaway folder, as e2e/pr/fix-coding-friction-r2.spec.ts `mkRepo` does) before the page loads or reload after. Each spec above calls it where it expects the row. This is "update on purpose" (fixture, not assertion): the assertions stay; the reason goes in the commit message. A spec that is about the quiet state asserts the row is absent. |
| 9. Strings | to check | "Start a coding session…" is new. R/plugins/claude-code/palette.ts labels are plain English today ("New session without a project" has no key in src/shared/locales/de.json) and the existing rows "Start a coding task…"/"Start coding session" have keys (de.json:3758). | Check at write time how the palette renders `label` (`t()` or not). If it translates, add the key to all locales and run the parity test; if it does not, follow the neighbours. Baseline: the desktop locale-parity test already fails on build; pass means no new missing key. |

Verified: finding 1 and 2 by reading the cited lines; finding 7 by reading apps.ts and the protocol type; the fresh-root behaviour in finding 8 follows from GP-2's `defaultIds()` (S/plugins/registry.ts, `optIn` skipped) and from `agents.ts:71` being the only reader. No probe test was needed. Not verified by running: the full e2e list in finding 8 (read, not run).

## Decisions (made here, from DECISIONS.md and the design)
1. "In use" is the design's three triggers, no more (config repos, any session, any Bot with `claude-code`). A Bot with an unset plugin list is legacy and does not count.
2. One hook for both pages: `useCodingRows(owner, selectedCrew)` in R/plugins/claude-code (next to `useCodingInUse`) returns `codingOn && inUse && owner?.kind === 'bot' && !selectedCrew`. `NewTabPage` and `OpenBox` call it; neither names `claude-code`. Core cannot import from a plugin directory today (check `lib/pluginHost` for the existing seam; if there is none, the hook is exported through `lib/botPlugins.ts`'s sibling `lib/codingInUse.ts`, which the plugin registers a provider for, so no coding name sits in core). The implementation picks the seam that already exists; "a family name in core" is a blocking review item.
3. No server change except the `optIn` flag on `AppRow`. No migration, no stored change.
4. The palette row is always on (design: "one always-on row"), so a fresh owner reaches coding from ⌘K and ⌘⇧C. ⌘⇧C is unchanged.
5. The coding pane's own start box, the Coding pane, the sidebar folder drop, Terminal rows, the Computer group and Go > Coding stay as they are (DECISIONS rule 5).

## Tests planned
All written before the fix and failing without it.
- Unit, desktop `src/test/botPlugins.test.ts` (new): `botHas` with a list that holds the id, one that lacks it, an unset list with `whenUnset` false and true, an archived/undefined Bot.
- Unit, `src/test/codingInUse.test.ts` (new): pure `codingInUse` for each of the three triggers alone, none, and a Bot with an unset list; the cache returns one fetch for two calls inside 10 s.
- Unit, `src/test/openBox.test.ts` (extend): `tabModel`/`boxModel` with `coding` false give no `newcode`, no `startcode`, and `/c`, `/code`, `/coding` fall through (a web search row first); with `coding` true they are as today. (Most exist; add the `/code` and `/coding` aliases and the group list for the quiet state.)
- Unit, `src/test/palette.test.ts` or a new claude-code palette test: `paletteActions()` with a faked `codeApi.config` returns `cc-start` first on a config with no repos; `run` calls `select`, `navigate('chat')` and `requestCodeComposer` on the open Bot, and toasts "Add a Bot first" with no Bot.
- Server, S `apps.test.ts` or `plugins/optin.test.ts` (extend): `appRows(ctx)` gives `optIn: true` for the six coding plugins and no `optIn` key for any other row (the generic claim: every row with `optIn` has a manifest with `optIn`).
- Protocol type: `pnpm -C packages/protocol` typecheck covers the new optional field; the desktop apps test fixtures keep compiling.
- E2e `packages/desktop/e2e/pr/feat-gp-6a-quiet-coding.spec.ts` (new, BOATHOUSE_FAKE_PROVIDER=1, fresh BOATHOUSE_DATA_ROOT, HARNESS.md ports): fresh root: the New tab has no `ntp-start-coding`, `/c` shows a search row, ⌘K finds "Start a coding session…", Enter opens the Coding pane with the start box focused, ⌘⇧C does the same; after adding a project the New tab shows the row and `/c` reaches it; a Bot made from the Coding template (which holds `claude-code`) shows the row on its New tab with no project; the New Bot dialog still offers Coding.
- Update on purpose the e2e specs in finding 8 (helper `markCodingInUse`); each keeps its assertions.
- Prove each new unit test fails without the fix per pkg-common: commit, check out the parent's NewTabPage.tsx, OpenBox.tsx, palette.ts and apps.ts, run, restore.
- Typecheck desktop, server and protocol; `pnpm test:scoped --no-e2e` from the worktree root. Baselines to record first: prompt-budget, locale-parity, and the GP-2 baseline list in fix-GP-2.md "Round 1" (approval golden, snapshot golden, slots, browsermcp wiring, v3 catalog states).

## Files touched
R/lib/botPlugins.ts (new), R/components/{NewTabPage.tsx, OpenBox.tsx}, R/plugins/claude-code/{palette.ts, inUse.ts (new)} (plus the plugin's registration seam, `index.ts`, only if the hook needs one), P/index.ts, S/apps.ts, new and extended tests, the e2e spec and helper, locale files if finding 9 says so. NOT touched: openBox.ts logic, BotEditor.tsx, StagePanels.tsx, onboarding/appsList.ts (GP-6b), Stage.tsx.

## Risks
- Rows appear a beat late on first open (the config and session fetch), by design; the e2e waits on the row, not a fixed time. A flash of rows that vanish is avoided by starting at false.
- Stacked on GP-2 and QF-E2: if either changes `defaultOn`/`optIn` in registry.ts or types.ts, this package's `AppRow` change merges with it.
- Overlap: NewTabPage.tsx and OpenBox.tsx with the I18N packages, and the GP-6b files with this one only through `botPlugins.ts`; GP-6b imports `botHas`. Merge build first.
- A hook that reaches the plugin from core must not put "claude-code" in core. Follow the existing plugin seam.
- An existing install's `claude-code` Bot keeps trigger (c) true until the owner accepts GP-6b's toast; QA that scenario by adding the plugin to a Bot's list.

## Owner calls
None.

## Blocking in review
A coding path unreachable on a fresh root (⌘K row, ⌘⇧C, the Coding pane, Go > Coding); a changed ⌘T, ⌘N or ⌘⇧C; a Bot setting deleted or reset; a family name inside core files (openBox.ts, botPlugins.ts, appsList.ts); `optIn` read by anything but the generic consumers; an e2e assertion weakened instead of a fixture changed.

## Round 1 (fix; no review, spec scope)
Merged origin/build (clean, 38 commits), then implemented. Commit a3048cd05 on feat/gp-6a-quiet-coding.

Changed (R = packages/desktop/src/renderer/src):
- R/lib/botPlugins.ts (new, `botHas`); NewTabPage.tsx and OpenBox.tsx use it for the computer check and `useCodingRows` for `coding`.
- R/lib/codingRows.ts (new): the core seam, a glob of `plugins/*/inUse.ts`; names no plugin. R/plugins/claude-code/inUse.ts (hooks `useCodingInUse`, `useCodingRows`) and inUseModel.ts (pure `codingInUse`, 10 s `createInUseCache`).
- R/plugins/claude-code/palette.ts: `cc-start` first row; `startIn(repoId?)` shared.
- protocol index.ts `AppRow.optIn`; server apps.ts `row()` sets it.
- e2e: fixtures.ts, new e2e/pr/feat-gp-6a-quiet-coding.spec.ts.

Tests and proofs (parent of the code commit = 38094bbb0, palette.ts and apps.ts checked out from it, then restored; tree clean after):
- ccPalette.test.ts: 2 tests fail at parent (log scratchpad gp6a-proof-palette.log: 0 pass, 2 fail), 2 pass at HEAD.
- server plugins/optin.test.ts "Apps rows carry optIn": fails at parent (gp6a-proof-optin.log: 11 pass, 1 fail), 12 pass at HEAD.
- botPlugins.test.ts, codingInUse.test.ts test new modules (missing at parent by construction); openBox.test.ts quiet-state test pins existing pure behaviour (passes at parent too; kept as the contract the pages now rely on).
- Desktop unit (openBox, botPlugins, codingInUse, ccPalette): 40 pass, 0 fail (u2.log had 2 palette failures from a missing `window` stub, fixed; u3.log ccPalette alone 2 pass).
- Typecheck desktop (tsconfig.web.json), server, protocol: clean.

Decisions:
- Finding 8: instead of calling `markCodingInUse` in 13 specs, the e2e seeded roster (fixtures.ts mk()) holds `claude-code` (trigger c), which restores the pre-GP-2 fixture state for every spec at once. Assertions untouched. The new spec removes it from all Bots first. No separate `markCodingInUse` helper was needed.
- Finding 4 label: plain English like its neighbours (palette labels are not translated); no locale key.
- The in-use read is not refreshed on `codeStore` changes: mount fetch plus 10 s cache (a new project shows on the next New tab open). Left out as not needed for the three triggers.

Not run: the e2e specs (Electron build too slow under heavy.sh pressure); see handoff.

## Round 2
- Blocking 1: probe showed the row is first for "Start a coding session" once the async plugin rows load (the label matches by prefix, score 80). The real failures were (a) the spec asserting before the rows loaded and pressing Enter early, and (b) at small-dark, the Cmd-K close restoring focus to the message box after the coding box asked for focus. Fix: spec waits for the row and asserts it first; palette.ts `startIn` delays `requestCodeComposer` by 150 ms (COMPOSE_AFTER_CLOSE_MS). Also removed a stray Escape before Cmd-K that hid the stage.
- Blocking 2: spec green at small-dark and large-light (4/4, log r2-e2e.log); shots in audit-1219/prs/shots/GP-6a/.
- Blocking 3: recorded in the PR body.
- Tests: ccPalette.test.ts updated for the delay (passes with `--experimental-test-module-mocks`). Proof the fix matters: the e2e failed at the focus assertion at small-dark before the delay, passed after.
- Scoped run had 2 server failures (ownerstart.test.ts 26, 47) under parallel load; both files pass alone (29/29); server code untouched this round.
- Left: inUseCache clear on project add (minor, not done).

## Round 3
- Blocking 1: the clipped small-dark shot was a capture artefact (Split layout at 900px puts the chat drawer over the Stage). e2e spec `shot()` helper takes pictures in Full (Cmd-O) at narrow widths and restores Split. quiet-newtab-small-dark.png re-captured and checked: whole page visible, no coding row. The avatar overlapping "Stop" labels is the Full layout's edge tab (pre-existing, owner-visible, not this package).
- Blocking 2: spec now writes inuse-newtab-project-* and inuse-newtab-bot-* at small-dark and large-light; checked the project shots show "Start coding session".
- Tests: e2e spec 4 passed (g6r3-e2e.log), tsc desktop web exit 0 (g6r3-tcd.log). No product code changed, so no failing-without-fix proof applies (spec and shots only).
- Left: inUseCache clear on project add, 150 ms delay (minor, unchanged).

## Round 4 (review 3 blocking 1: edge tab over the Stop labels)
- Fix: `.ntp` in components/stage.css had 16px side padding; now 52px each side (the edge tab is 40px, 46px on hover/open, on either side), so New tab row actions never sit under it. REFERENCE.md regenerated (`pnpm ui:ref`, no diff).
- Test: e2e spec `expectClearOfEdgeTab` (every `.ntp-row` and child must not intersect the `chat-edge-tab` box), run in `shot()`, which test 1 now calls with or without GP6A_SHOTS (Full layout at narrow widths).
- Proof it fails without the fix: electron-vite bundle built from parent css (a18270306~1 stage.css), spec at HEAD: small-dark failed with 12 overlapping elements (g6r4-proof2-e2e.log); with the fix built, 4 passed (g6r4-shots2-e2e.log).
- Shots re-taken (all 8 in prs/shots/GP-6a); quiet-newtab-small-dark, cmdk-row-small-dark opened: Stop labels clear of the avatar.
- scoped `--no-e2e` exit 0, desktop tsc web exit 0.
- Decision: fixed in this package (one CSS line) rather than deferring to Stage's owner.

## Round 0 status
Spec only; no product code changed. The worktree was created from origin/feat/gp-2-general-default and `pnpm install --frozen-lockfile --offline` finished (log under $TMPDIR/gp6a-install.log).
