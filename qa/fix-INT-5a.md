# INT-5a: the Settings > Integrations page (nav, registry, card grid, Connect dialog)

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/intg-5a, branch feat/int-5a-ui. Stacked on origin/feat/int-4-oauth-life (3b6468d6e, INT-4 round 2), which stacks on INT-3b, 3a, 2 and 1; none of those is in origin/build yet (`git merge-base --is-ancestor` says not merged). Merge origin/feat/int-4-oauth-life again if it moves, and origin/build once INT-1 to INT-4 land. Never rebase. `pnpm install --frozen-lockfile` ran through heavy.sh and finished (log: scratchpad i5a-install.log; re-run if node_modules is missing). No product code changed in this step; tree clean.

Design: audit-1219/design/integrations.md section 5.1 and "INT-5" (lines 281-294); decisions D1, D8, D12 (iOS is INT-8), D13. Handoff note: audit-1219/handoff/INT-5a.md (started by this spec). Pre-reads: handoff/INT-4.md, handoff/INT-3b.md, qa/fix-INT-4.md. Note the design says branch feat/int-5a-page; the workflow names feat/int-5a-ui, and the packages file wins.

## Scope
5a is: the nav entry, the settings-registry rows, the page, the card grid with its states, the Connect dialog, and the deep-link target. 5b (not here) is card detail, tool grouping UI, the Apps-page filter, e2e and the five-mode screenshots. Where 5a needs a card to open "in place" (clicking a card body), it opens a minimal stub detail that 5b replaces: back button, header, status, Connect/Sign in again/Retry, Disconnect. See Decisions D-5a-3.

Findings owned: INT-5-1 (no one-click surface) and INT-5-2 (Recommended cards for MCP open the generic dialog). INT-5-3 (per-tool Segmented, Allow on risky rows) is 5b's.

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| INT-5-1 | confirmed | desktop `lib/nav.ts:23` (`SETTINGS_PAGES` has no integrations page), `lib/nav.ts:12-17` (no group entry), `pages/Settings.tsx:57,184` (no page, `ICONS` is a total `Record<SettingsPage,..>`), `pages/Apps.tsx:111` (the only entry is "Add a custom app", opening `AddMcpDialog`: URL, name, token, review, approve), protocol `settings-registry.ts:12` (`SettingsTarget` has no `integrations`) | New page `integrations`, new `Integrations.tsx`, new `ConnectIntegrationDialog`; see Plan |
| INT-5-2 | confirmed | server `plugins/recommended/catalog.ts:32-33` (Context7 and DeepWiki are `how: { kind: 'mcp', url }`, opened through `Apps.tsx:85-90` `start()` into the generic dialog; GitHub at :31 carries a "paste a personal access token" note and has no catalog entry, so it stays as is) | Context7 and DeepWiki become `{ kind: 'navigate', target: 'settings:integrations/<id>', label: 'Connect' }`; Apps.tsx needs no change (the `navigate` branch exists, :88). INT-3a catalog has `context7`; add `deepwiki` only if the catalog has it (check `catalog.json`; else leave DeepWiki on `mcp`) |
| INT-5-3 | not 5a | `AppDetail.tsx:27,179` | 5b |

Deep-link gap found while checking (confirmed, 5a must fix): the server already emits `settings:integrations/<id>` as the placeholder's `connectVia` target (`integrations/index.ts` `placeholder()`) and as the lapse notice's `href` (`lapseId` block, ~:75). `settingsPage()` (nav.ts, around `settingsPage`) splits only on `#`, so `integrations/notion` resolves to no page and the click does nothing. Fix: `settingsPage` maps `integrations/<id>` to `integrations`, and a new `integrationTarget(target)` returns the id (and `?connect` is not used: the Connect card from a chat means "open the card with auto-start" per design 5.3, so the id alone starts the dialog when the entry is connectable and not connected; an already connected id just opens the card).

## Plan (files)

Desktop (D = packages/desktop/src/renderer/src):
1. **Nav and registry (own commit, as the design asks):**
   - `lib/nav.ts`: add `'integrations'` to `SETTINGS_PAGES` right after `'connections'`; add it to the "Connections" group (`['backends','connections','integrations']`); `settingsPage()` and `integrationTarget()` as above.
   - protocol `settings-registry.ts`: add `'integrations'` to `SettingsTarget`; new rows with ids: `integrations.list` (label "Integrations", kw slack, notion, linear, sentry, airtable, mcp, connect, sign in, accounts, services; `ios: true` is NOT set, iOS is INT-8), `integrations.add-server` ("Add a custom server"). Remove `'integrations'` from the `apps.list` keywords (`settings-registry.ts:201`) and give the old words to the new row.
   - protocol `settingsNames.ts` (page label `integrations: 'Integrations'`, paths) and `palette.ts:27` label; `Settings.tsx` `ICONS` (`integrations: 'plug'`, the `tools` page already uses `plug`, so use `link` or `apps`; pick one that exists in `IconName`; decision D-5a-5), page switch case.
   - Tests that pin pages, updated on purpose: `settingsFreeze.test.ts:8`, `nav.test.ts:44,128`, `seamless.test.ts:12`, `settingsPages.test.ts`, `settingsRegistry.test.ts` (`FILE_PAGES` gets `pages/Integrations.tsx: ['integrations']`), protocol `settings-registry.test.ts`, `e2e/pr/settings-registry.snapshot.json` (regenerate with the spec's own update path, read the diff), `settingsNames.test.ts`.
2. **Page `pages/Integrations.tsx`** (new; page-level, not a plugin settings block, because the Settings pages are rendered from the core switch and `FILE_PAGES` pins the file): loads `api.integrations()` (new, `GET /api/integrations`) and `api.managePlugins()` (rows with `integration` set carry `state`, `reachable`, `reachClass`, `account`, `connect`); merges by catalog id (`row.integration === item.id`). Grouped by `category` in the order Work, Developer, Data (map `work`/`dev`/`data`; unknown categories go last under their own title). Cards reuse the exported `Card` from `Apps.tsx` (move nothing; import it). Brand icon `AppIcon`, name, description, status pill, **Unverified** `badge` when `status === 'unverified'`, account label as `sub`. The Connect `Button` goes in the card's `footer` (a sibling of the card button, never nested; `Card` already does this). A last `AddCard`-style card "Add a custom server" opens the existing `AddMcpDialog` (`setting="integrations.add-server"`). Search: the Settings search box filter (`useAppsFilter`) narrows names and descriptions.
3. **Pure helper `lib/integrations.ts`** with `cardState(item, row)` returning one of: `available` (Not connected), `connecting` (UI-local, passed in), `connected`, `needs-signin` (row.state `needs_connection` while a stored server exists, i.e. `item.state === 'connected'`), `review` (row.state `needs_review`, label "Review changes"), `unreachable` (`row.reachable === false`, "Cannot reach <Name>", Retry, shows `reachClass` in words), `vendor-app` (`item.needs === 'vendor-app'` with `item.byo`: button "Set up with your own app"), `unavailable` (other `needs`: no button, the `blocker` text as hint). Unverified is a badge, not a state. Pill label and tone come from here so the card test and the page agree.
4. **Connect dialog `components/apps/ConnectIntegrationDialog.tsx`** (new, `Modal` + `Field` + `Select`, `t()` everywhere, no raw `<button>`, no `title=`):
   - Step 1 (only when `item.server.variants` exists): **Access** `Select` (Linear: Full access / Read only; labels from the entry's variant `name`). Entries without variants skip it.
   - Step 1b (`item.byo`): fields Client ID and Client secret (`input type=password`, sent once, never stored in component state after the request, cleared on close), a guided panel: numbered steps, the redirect URLs (from `GET /api/integrations/:id/manifest`, monospace and copyable through `Tip` + Button), the manifest in a read-only `textarea` with Copy, and a link button "Open Slack's app page" (`openExternal` of `consoleUrl`, https only). The secret is never logged or put in the URL.
   - Step 2: sign in. For `auth.kind === 'none'` skip straight to review (`connectApp(pluginId, { step: 'review' }...)`, i.e. first call with no step, like the generic dialog). For OAuth: `runOAuth` with `listen: () => window.desktop.oauthListen(item.redirectPorts)` (the preload already takes `ports`; main `checkPorts`), `start` = `connectApp('mcp:<id>', { variant?, clientId?, clientSecret?, step: 'start', redirectUri })`, `open` = `oauthResult`, `finish` = `connectApp(..., { step: 'finish', code, state, iss, error })` which returns the review. The server returns `ports` on start when the entry pins them; the UI trusts the item's `redirectPorts` for listen (the call must happen first) and does not re-listen.
   - Step 3: **Review**: every tool with a class badge (Read, Change, Always asks) and the granted scopes from the entry (`auth.scopes`); then **Add** sends `step: 'approve'` with `hash` and `ticket`. Class labels: see D-5a-4 (a small, plugin-only server edit).
   - Step 4: done. 5a closes the dialog and reloads; the "Turn on for" choice is INT-6's (D8), so after Add the Bot toggles are all Off unless "New Bots" is On, which is the already-built default (`autoEnable: false`). The done state says plainly "Connected. Turn it on for a Bot in the Bot's apps list." with a link `Open Apps`; INT-6 replaces that line with the Select.
   - Errors from the server show as a `Banner` kind error with a "Try again" path; Cancel at any step discards; a failed sign-in or a cancelled browser tab returns to step 2 with the message. Busy state disables the primary button and shows `loading`.
   - Keyboard: `Modal` focus trap and Escape (existing), primary action on Enter in the fields, focus returns to the card's Connect button on close.
5. **Card states in place** (the stub detail, D-5a-3): needs-signin card shows "Sign in again" (re-sign-in path: `connectApp(pluginId, { step: 'start' ... })` goes through `reSignIn`, servers.ts:571, with `ports` from the item); unreachable shows Retry (`POST /api/integrations/:id/retry`, new `api.integrationRetry`); review shows an "Review changes" button that opens the existing accept-changes flow (find it in `AppDetail`; reuse, do not copy). Disconnect is `askConfirm` then `POST /api/integrations/:id/disconnect` `{ confirm: true }`; the result's `wording` picks the sentence ("Revoked at <vendor>" or "Removed from Tabs. To finish, remove Tabs in <vendor> settings") with the docs link.
6. **Deep link:** `context.tsx:429` already calls `settingsPage(target)`; add: when `integrationTarget(target)` returns an id, store it for the page (`openIntegrationNext(id)` beside `openAppNext`, `lib/tour.ts` pattern) and the page opens that card; if the entry is connectable and not connected the Connect dialog opens at once (auto-start, design 5.3); if the id is unknown the page opens with no card and a one-line hint. Test: the target string forms `settings:integrations`, `settings:integrations/notion`, `settings:integrations/notion#integrations.list`.
7. **Server (plugin only, in SP/integrations/index.ts and recommended catalog):**
   - `placeholder().connect`: on a `review` result add `class` per tool and `scopes` (the entry's `auth.scopes`), using `classify(tool, { table: e.tools, trustHints: e.tools.trustReadOnlyHints })`. Additive fields only; the generic dialog ignores them. `servers.ts` is not touched.
   - `recommended/catalog.ts`: Context7 and DeepWiki to `navigate` (INT-5-2).
   - `GET /api/integrations` already carries everything the grid needs (`redirectPorts`, `byo`, `grantedScopes`, `server.variants`, `docs`). No new route except none; `manifest`, `retry`, `disconnect` exist.
8. **api.ts:** `integrations()`, `integrationManifest(id)`, `integrationRetry(id)`, `integrationDisconnect(id)` (types are in protocol already: `IntegrationsResponse`).
9. **i18n:** every string through `t()`/`tn()`; `pnpm i18n extract` (rewrites `i18n/en.json`), `pnpm i18n:check` green, `i18n/baseline.json` untouched unless the ratchet needs a lower number. The other locales fall back to English until the release top-up (as `docs/i18n.md` says).

## Tests planned (each fails without the fix; proof recipe in pkg-common)
- `desktop/src/test/integrationsCard.test.ts` (new; `renderToStaticMarkup`, like cardRobustness.test.ts): `cardState` for all eight states from fixture `IntegrationItem` + `AppRow`; the rendered card for each state: pill text, the Unverified badge, Connect button present only for connectable states, the Connect button not nested inside the card button (no `<button` inside `<button`), vendor-app shows "Set up with your own app", unreachable shows Retry and the class sentence, no secret or token string anywhere in the markup.
- `desktop/src/test/integrationsNav.test.ts` (new) plus the updated pin tests above: `settingsPage('settings:integrations/notion') === 'integrations'`, `integrationTarget` forms, an unknown id, a path with `..` or a query is rejected (id must match the catalog SLUG regex), `visibleSettingsPages` order, registry rows resolve and `integrations.list` keywords find "slack" and "notion" in the Settings search (`settingsSearch` helper in `SettingsSearch.tsx`/`palette.ts`, whichever the existing test uses).
- `desktop/src/test/connectIntegration.test.ts` (new): the dialog's request sequence against a fake `api`: variant chosen goes in every call; non-byo never sends clientId or clientSecret; byo sends them only in `start`; `oauthListen` called with `redirectPorts`; `approve` carries the reviewed `hash` and `ticket`; a failure on finish returns to the sign-in step with the message. The request logic lives in a pure `lib/integrations.ts` function (`connectSteps`) so it is testable without a DOM.
- server `plugins/integrations/connect.test.ts` (extend): the review step has `class` on every tool (read, change, always-asks by the entry's table and by annotations) and `scopes`; an entry with a risky table lists those tools as the risky class; the field is additive (a hand-added server's review has none). `recommended` resolve test: context7 resolves to `navigate`.
- Commands (after Node PATH export): server `HEAVY_SLOTS=3 sh .../heavy.sh pnpm -C packages/server exec tsx --test --test-timeout=120000 src/plugins/integrations/connect.test.ts src/plugins/recommended/*.test.ts`; desktop `HEAVY_SLOTS=3 sh .../heavy.sh pnpm -C packages/desktop exec tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000 src/test/integrationsCard.test.ts ...`; typecheck `pnpm -C packages/desktop typecheck` and server/protocol `tsc`; `pnpm test:scoped --no-e2e`; `pnpm i18n:check`; `uiRatchet.test.ts` stays green (it is in the desktop test glob).
- Screenshots and the e2e (`e2e/pr/feat-int-5-ui.spec.ts`) are 5b's. 5a still takes a Playwright look at the grid in glass-light and solid-dark against the fake server (own PORT in 48000-48989, fresh `BOATHOUSE_DATA_ROOT`, fake MCP and fake OAuth from INT-2's testkit) and reads the images with Read; paths go in the PR body. No real sign-in anywhere.

## Risks
- The Settings page list is pinned by five tests and an e2e snapshot; each update is deliberate and must be read, not regenerated blindly.
- `ICONS` in Settings.tsx and `CORE_PAGES` are total records: missing keys fail `tsc`, which is the safety net.
- `oauthListen(ports)` with a Slack-style pinned port: if the port is busy the main process throws; the dialog must show the message and offer retry (test it with the fake).
- A client secret typed in the byo step must not reach `console`, `audit` or the URL; the server seals it. The component test greps the markup and the request log for the sentinel secret.
- Merge traps: INT-5b and INT-6 both edit `Integrations.tsx`; keep the file small and the card/dialog in their own files (`components/apps/IntegrationCard.tsx`, `ConnectIntegrationDialog.tsx`) so 5b's detail is a new file and INT-6's step is one component.
- Blocking-in-review list (design): raw `<button>`, hand-rolled popover, native `title`, free text for a known set, hard-coded colour or radius, new blur layer, Allow for a risky row (none is shown in 5a), English-only strings. All avoided.

## Decisions (made here; DECISIONS.md and the design answer them)
- D-5a-1: The page is a core Settings page in group "Connections", id `integrations`, label "Integrations" (design 5.1). Not a plugin block, because the page list and `FILE_PAGES` are core-owned.
- D-5a-2: Categories render in the order Work, Developer, Data; headings via `t()`.
- D-5a-3: The card detail is 5b's. 5a ships a minimal in-place stub (header, status, Connect/Sign in again/Retry/Review, Disconnect, docs link) so every card state is actionable and testable now; 5b replaces the stub with the full detail (Access, Available to, grouped tools, trust switch, scopes).
- D-5a-4: The review step's tool classes are computed in the integrations plugin by wrapping `placeholder().connect` (no edit to the generic MCP connect), as an additive field. If the wrapper proves awkward, show names and descriptions only and move the class labels to 5b; that is the only allowed cut.
- D-5a-5: Page icon: reuse an existing `IconName` (no new icon asset); pick the nearest to a plug or link and record it in the handoff.
- D-5a-6: The "Turn on for" step is INT-6 (D8). 5a leaves new connections Off for every Bot and says so in the done step.
- D-5a-7: iOS is untouched (INT-8, D12). The registry rows are `mac` only.

## Owner calls
None. Real-service sign-in and the Unverified-to-verified flip stay with the owner's manual QA (D13).

## Round 1 (fix round 1, no review; the spec's scope, built on 3b6468d6e)

Commit 78e4f48bc (plus a record commit). Branch feat/int-5a-ui. Handoff: handoff/INT-5a.md. PR body: prs/INT-5a.md.

### What changed (files under packages/)
- desktop: `lib/nav.ts` (page, group, `integrationTarget`, `settingsPage` maps `integrations/<id>`), `lib/palette.ts`, `pages/Settings.tsx` (icon `cube`, page case), `pages/SettingsSearch.tsx` (search box narrows the cards), new `pages/Integrations.tsx`, `components/apps/{IntegrationCard,IntegrationStub,ConnectIntegrationDialog,AppCard}.tsx`, new `lib/integrations.ts` (cardState, pills, actions, grouping, the connect request sequence), `lib/tour.ts` + `lib/bus.ts` + `context.tsx` (deep-link hand-off `openIntegrationNext`, event `integrations:open`), `api.ts` (integrations, manifest, retry, disconnect), i18n/en.json (extracted).
- protocol: `settings-registry.ts` (target, rows `integrations.list`, `integrations.add-server`, `apps.list` lost the word "integrations"), `settingsNames.ts`.
- server (plugins only): `integrations/index.ts` (`withClasses` wraps the placeholder's review), `recommended/{catalog,index,resolve}.ts` (Context7 and DeepWiki to `navigate` with `integration` and `url`).
- Pins updated on purpose: settingsFreeze, nav (EMITTED, Parity desktopOnly gains `integrations`), seamless, settingsRegistry FILE_PAGES, protocol registry counts 361 and 293, e2e snapshot (an Integrations page with the two rows, off and on), e2e settingsNav labels.

### Decisions
- D-5a-5: page icon `cube` (no `link` icon exists; `plug` is the Tools page).
- D-5a-4 taken, with one narrowing: the review classes come from the entry's table and the tool name's leading verb only, because annotations are not in the review result before approval and `servers.ts` is not touched. A read tool not listed in the entry's `reads` shows "Change" (stricter, never looser). Recorded in the `withClasses` comment.
- `Card` moved to `components/apps/AppCard.tsx` and re-exported from `pages/Apps.tsx`: the page imports `import.meta.glob`, which a node test cannot load, so the card test could not import it from there.
- Recommended rows Context7/DeepWiki carry `integration` (and `url`): `registered`/`connected` in recommended/index.ts treat them as registered and use `hasMcp` (integration id, then the address), as before.
- iOS: Parity.swift untouched; `integrations` added to the Parity test's desktop-only list until INT-8.
- The review-changes card opens the existing Apps detail (its Accept flow) instead of copying it.
- Client secret is cleared from component state after every sign-in attempt (success or not) and on close.

### Tests
- New desktop: integrationsCard (4 render tests plus states and grouping), integrationsNav, connectIntegration (11). New server tests in connect.test.ts (2) and resolve.test.ts (1).
- Failure proof (parent 3b6468d6e): see handoff/INT-5a.md for the logs.

### Left out
- Screenshots of the grid (glass-light, solid-dark) and the e2e spec: 5b owns the e2e and the five-mode shots; the heavy queue was 20+ minutes per command, so the Playwright look was not taken here.
- `pnpm i18n:check` reports `WorktreeSettings.tsx: 10 hard-coded strings (allowed 0)`: a file this package does not touch (pre-existing at base).
- Other locales fall back to English until the release top-up.

## Round 2 (fix round 2, review qa/reviews/INT-5a-1.md)

### Items
1. **No screenshots**: new `packages/desktop/e2e/pr/feat-int-5a-ui.spec.ts` stubs the integrations routes in the renderer (`stubApi`) and shoots every state at small-dark (900x600) and large-light (1600x1000), plus 760x480. Shots copied to `audit-1219/shots/INT-5a-r2/`. Increase Contrast and Reduce Transparency are the root classes `hi-contrast` and `glass-solid` that `main.tsx` sets from the system; the spec sets them directly (the OS settings cannot be flipped from a test).
2. **Slack dialog layout**: `ConnectIntegrationDialog.tsx` splits `Guide` (hint, numbered steps, Open page button) from `GuideDetails` (redirect addresses, manifest), with the Client ID and secret between them. Steps use `.byo-steps` (plain `ol`, `styles.css`), not `.list`. A hint shows while Sign in is off. The info Banner became a plain hint (it also removes the bare-dot icon the review noted). At 760x480 the body scrolls (the Client ID label shows at the fold); the spec scrolls the secret into view. REFERENCE.md regenerated (`pnpm ui:ref`).
3. **Retry sends an empty secret**: new pure `canRetrySignIn(item, choice)` in `lib/integrations.ts`; the Banner's Retry is passed only when it is true (a bring-your-own entry needs the id and a retyped secret). The secret is still cleared after each attempt (decision kept: never held in state). Test in `connectIntegration.test.ts`; the spec asserts no "Try again" after a failure and that it appears after the secret is retyped.

### Proof
- Commit 1 (code + unit test), parent 111a660d9: with `lib/integrations.ts` from the parent, `connectIntegration.test.ts` fails (0 pass, 1 fail: `canRetrySignIn` is not exported). Log scratchpad i5a2-proof.log. Tree restored.
- Minor review items: loopback listener left open on close (main closes it on the next listen; not changed); info Banner dot fixed by dropping the Banner.

### Left
- Review-class "Change" for reads not in `reads` (unchanged, documented).
- e2e spec was run only at small-dark and large-light (each in the 17 shots above).
