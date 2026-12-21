# Triage: e2e page-level chat selectors match two chat panes

Repo natejly/boathouse, origin/build fcaede318 (clean checkout wt-base). Class: BOTH (tests stale, plus real product defects in the hidden chat).

## 1. Cause and intent

- Commit 86761a0c1 (2026-12-01, "Keep open pages and tabs alive ...") added keep-alive: `Stage.tsx` line ~338 `botChats = <KeepAlive active={selected.id} render={id => <ScopedBot agent><Chat bare/></ScopedBot>}>` keeps the last 8 visited Bots' chats mounted inside `<div hidden>` wrappers (`components/KeepAlive.tsx`). The commit message states it: "per-Bot chats (LRU 8) ... stay mounted and hidden; polls and shortcuts gate on useViewActive()". Code comment in Stage.tsx: "the last 8 visited Bots' chats stay mounted (hidden, scoped to their own Bot)".
- #828 (a292768f7) is why the Main (Tabby) chat is already open after boot; keep-alive is why it STAYS in the DOM after another Bot is opened. Together: after boot + opening Bot X there are two `.chat` sections.
- Intended product behaviour: yes (keep scroll, drafts, live state). Not split view, not per-Bot layout. The whole chat view is also kept mounted (hidden) behind Settings (App.tsx KeepAlive).
- Why tests break: Playwright strict mode counts hidden elements. `page.locator('.composer')`, `.composer textarea`, `.transcript`, `getByLabel('Message')`, `getByPlaceholder(/^Message/)` all resolve to 2. `getByRole(...)` ignores `display:none`, so role queries still see 1 (probe: `getByRole('region',{name:/^Chat with/})` = 1, includeHidden = 2).
- Reproduced on clean build (wt-tri-two-chats, same commit): composer.spec.ts:4, canvas.spec.ts:20, chromeimport.spec.ts:77 (via stage.ts openStagePanel 'Computer'). Exact strict-mode errors as in the task. The sweep log lists 80 failures of 132 run, but it prints names only, so not every one is this cause: the builder must re-run after the fix and triage the remainder separately.

DOM facts (probe A, real app): `.cs-chat-in` holds two wrappers: `<div hidden>` (Tabby, computed display none) and `<div style="display: contents">` (shown Bot). `.composer` 2, `.transcript` 2, `.chat` 2; shown-only selector below gives 1 each; inside Settings the shown count is 0 (whole view hidden) which is right.

## 2. Product side: what is sound

Probe A/D (wt-tri-two-chats/packages/desktop/e2e/pr/zz-probe-two-chats.spec.ts, run on large-dark; all 4 passed, data in the probe):
- Hidden chat is inert: `display:none`, `textarea.focus()` does not take (hiddenFocusTook false), zero tabbable elements, not in the accessibility tree.
- No duplicate DOM ids (only per-entry `entry-<uuid>`, unique across chats). Duplicate aria-labels exist only inside the hidden chat (invisible to AT).
- No running animations in the hidden chat (animsInHidden 0).
- Hidden Bot's SSE stream is closed (D: stream for the hidden Bot id open=false) and over 25 s idle no request names the hidden Bot (only `GET /api/claude-code/sessions`, 13 calls, not chat related).
- Composer gates `focus-composer`, `prefill`, `reply-to` focus, file drag/drop and paste on `useViewActive()`; Chat gates `stop-run`, `open-computer`, mark-read.

## 3. Product defects (each separate)

### P1 (high): window-level approve shortcut approves a card in a chat that is not shown
`components/entries/ApprovalCardView.tsx:331-345`. The listener installed for every pending card (kept-alive hidden ones too) fires on `⌘↵` when focus is the body or an EMPTY composer, and picks "the last `.approval.pending` in the document", which can be in a hidden chat. No `useViewActive()` gate.
Evidence (probe B1): Bot A has a pending approval; user switches to Bot 01 (`pendingCards 1, visibleCards 0`), focus on page body, press ⌘↵: pending goes 1 to 0 and the transcript entry status becomes `approved`. The user approved a tool call they cannot see. Same in the Settings view (B4: pending 0 after ⌘↵ with Settings in front). Also reachable with an empty composer of another Bot (the handler accepts any empty `.composer`).
Fix: gate the effect on `useViewActive()` (add to deps) and restrict candidates to shown cards (`ref.current.closest('[hidden]')` is null, or `offsetParent`). Same gap in `plugins/core/widgets.tsx:40-46` (digit keys 1-9 answer "the newest `.wg-choice[data-active]`" in the document: a choice card in a hidden chat can be answered by a digit press; code reading, not run) and the Tab handler at ApprovalCardView:357-367 (harmless in practice: B2 showed Tab stays put).
Test that must pin it: e2e/pr spec: approval pending in chat A, open chat B, focus body, press ⌘↵, assert approval still pending and entry not approved; then return to A and assert ⌘↵ approves.

### P2 (medium): message navigation (Alt+Up/Down, turn-prev/next) flashes and scrolls in the hidden chat
`components/KeyNav.tsx:16-22 scrollTarget()`: `document.querySelector('.cs-chat')` then the first `.transcript`/scrollable in DOM order; hidden chats come first in DOM (LRU order) and the fallback `root.querySelector('.transcript')` (taken for a short chat with no scroller) returns the hidden one. Evidence (probe C1): Bot 02 short chat shown, Alt+ArrowUp: `.msg-flash` landed on "Hi, I'm Tabby..." with `inHidden:true`; the shown chat's 3 nav messages untouched (page has 16 `[data-nav-msg]`, 3 shown). Same root affects scroll-up/down, page-up/down because of `find(canScroll)` over hidden nodes only when they are scrollable (display:none gives clientHeight 0 so normally skipped; the fallback is the bug).
Fix: scope to the shown chat: `.cs-chat .chat:not([hidden] *)` instead of `.cs-chat`.

### P3 (medium): slash/mention popup of a chat stays on screen after that chat is hidden
Probe C2 + screenshot (`$TMPDIR/tri-shots/c2-stuck-popup.png` from the run): typing `/` in Bot 02, then switching Bot with `desktop:navigate` (what a notification click does; no pointer press) leaves the 18-row Commands `Popover` painted at the window's top-left (rect 8,8 633x586) over the new Bot's chat. `Popover` is portaled out of the hidden wrapper; its anchor is `display:none` so it lays out at 0,0. Escape closes it. Composer.tsx ~454 (`<Popover anchor={formRef} ... className="slash-list">`).
Fix: render the list only when `viewActive` (or reset `closed`/text popup state when `viewActive` turns false). Also audit other portaled Popovers opened from a chat (model picker, mode menu, attach menu) for the same.

### P4 (low-medium, by code reading, not run): `useViewActive()` is not false for chats hidden by layout
Stage.tsx hides the chat with `hidden={chatHidden}` (narrow window with Stage on) and `inert` (Full strip, window closed), but does not wrap it in `ViewActive.Provider value={false}`. There `active.current` stays true in Composer: `prefill`, `quote-text`, `focus-composer` and window drops/pastes go to a composer the user cannot see (focus silently fails, drop stages attachments in the invisible composer). Predates keep-alive; fix by providing `ViewActive` false when `chatHidden || (strip && !drawer)`. Needs a probe before the builder trusts it.

### P5 (low): `refresh-chat` reloads every kept chat
`Chat.tsx:136` `on('refresh-chat', () => load(true))` ignores the event's `agentId` (emitted with it at ApprovalCardView:319): up to 8 transcript fetches per approval. Gate on `agentId` match.

### P6 (low): screen-reader announcement and ⌘⇧A point at a card in a hidden chat
`ApprovalCardView.tsx:349-355` announces "Approval needed ... Press Command Shift A to jump to it" for any pending card; `KeyNav` `focus-approval` takes the last `.approval.pending` anywhere and `.focus()` on a hidden card is a no-op (probe B3: activeElement stays BODY). Announcing a background Bot's approval may be intended; the jump should switch to that Bot or the text should not promise it. Owner call.

Not defects: Tab navigation (B2), duplicate ids, hidden polling, hidden animation, hidden streams.

## 4. Test repair (smallest robust)

Exact selector of the shown chat: `.cs-chat .chat:not([hidden] *)`.
Proof (probe A): `.composer` 2 to 1; `.transcript` 2 to 1; `.chat` 2 to 1; in Settings 0 (correct); a crew thread matches too (not wrapped by KeepAlive). Equivalent `:visible` also gives 1 but needs layout; the CSS form works in polling `expect` and in Full/narrow layouts. Do not use `.first()`/`.last()` (order is LRU, not shown-last).

One helper, new file `packages/desktop/e2e/shownChat.ts` (no fixtures import, so `stage.ts` can use it without a cycle), re-exported from `fixtures.ts`:

```ts
export const SHOWN_CHAT = '.cs-chat .chat:not([hidden] *)'
export function shownChat(page: Page) {
  const root = page.locator(SHOWN_CHAT)
  return { root, composer: root.locator('.composer'), box: root.locator('.composer textarea'),
           transcript: root.locator('.transcript'), column: root.locator('.transcript-col'),
           in: (sel: string) => root.locator(sel) }
}
```
and in fixtures.ts: `export { SHOWN_CHAT, shownChat } from './shownChat'`.

Prototype applied (uncommitted) in /Users/natejly/Desktop/personal-agent/wt-tri-two-chats: new e2e/shownChat.ts; fixtures.ts re-export; stage.ts openStagePanel 'Computer' branch `const c = shownChat(page).box`; composer.spec.ts `shownChat(page).composer` and `shownChat(page).box` (replacing `getByLabel('Message',{exact:true})`); canvas.spec.ts `const box = shownChat(page).box`. The untracked e2e/pr/zz-probe-two-chats.spec.ts there is the probe: do not merge it.
Result before: 3 failed (strict mode errors above). After, same command: 3 passed (canvas 8.8s, chromeimport 0.6s, composer 0.4s).

Selector patterns to migrate (files / lines in e2e on fcaede318, `.ts` only; node count script, a file can be in several rows; 199 of 534 files touch a chat-ish class):
- `.composer` family (`.composer`, `.composer textarea`, `.composer button.send`, `.composer:visible ...`, `.composer-meta`, `.composer-wrap`): 140 files / 260 lines (`.composer textarea` alone 96 / 161)
- `getByLabel('Message',{exact:true})`, `aria-label="Message"`, `getByRole('textbox',{name:'Message'})`: 88 files / 134 lines (role form is already single; label form is not)
- `getByPlaceholder` / `placeholder^="Message X"`: 31 / 37 (named placeholders are already unique: leave unless they sit in a chained `.composer`)
- `.transcript` (+ `.transcript-col`, `.bubbles`, `:visible`): 66 / 136 (`.transcript-col` 12 / 20, `.bubbles` 6 / 9)
- `.assistant` (+ `.assistant .md`, `.assistant.msg`): 57 / 126; `.msg` 6 / 7; `.bub` 3 / 11; `.bubble.user*` and `.msg-flash`, `.reply-btn`/`.reaction*`: 9 / 15
- `.approval` (`.approval.pending`, `.approval:not(.resolved)`): 52 / 109 (hidden chats hold their own pending cards: counts like `toHaveCount(0)` can be wrong, not just strict errors)
- `.chat` (page-level, e.g. `.chat .assistant` in chatfix.ts:21): 24 / 42; `.wg-choice`/`.wg-*`: 14 / 33; `.typing*`: 24 / 57; `.slash-list`: 6 / 7 (portaled, but same hidden-chat leftovers until P3 is fixed)
- `Chat with ...` region/label: 14 / 19: role form fine; `getByLabel('Chat with X')` is not (matches hidden)

Mechanical rewrite (codemod, then review): for every string literal passed to `page.locator(...)`/`.locator(...)` starting with one of the classes above, prefix `${SHOWN_CHAT} ` (a leading `.chat ` becomes `${SHOWN_CHAT} `); `.composer textarea` becomes `shownChat(page).box`; `getByLabel('Message',{exact:true})` becomes `shownChat(page).box`. Leave alone: `.chat-stage`, `.cs-chat` (49 files) used for layout/state, `.stage`/`.wb-item` transcripts and composers of coding tabs and read-only session chats (`.ct-*`), locators already scoped under `.chat-stage[...]`'s Stage, and any assertion that deliberately checks the hidden chat (none found, but grep `[hidden]`). Rewrites inside `page.evaluate` strings need the same prefix. Also update the stale workarounds in genui.spec.ts:26 and canvas.spec.ts:36 comments ("since #828 ... wait for this Bot's own composer") to use `shownChat(page).box` with `toHaveAttribute('placeholder', /^Message Name/)`.

What not to change: no product change in the test PR; do not add `.first()`; do not replace a count assertion by `>0`; assertions stay as strong (a count scoped to the shown chat is at least as strong as the old page-wide count). Add `docs/testing.md` one line: page-level chat selectors must go through `shownChat(page)`; a lint-ish guard is optional: a unit test greping e2e for `page.locator('.composer` outside shownChat.ts.

## 5. Fix plan

PR A (tests, safe to land first): add shownChat.ts + re-export; migrate stage.ts and openBotChat first (they gate most specs), then codemod the rest in batches of ~30 files; docs/testing.md line.
PR B (product, with specs that FAIL on build today): P1 (gate approve + choice digits on shown), P2 (KeyNav scope), P3 (popup), then P5; P4 after a probe; P6 owner decision.

Proof commands (from packages/desktop of a built worktree, node 22, through heavy.sh, own `--output`):
`BOATHOUSE_NO_FOCUS=1 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh ./node_modules/.bin/playwright test -c e2e/playwright.config.ts --project large-dark --output "$TMPDIR/x" e2e/composer.spec.ts:4 e2e/canvas.spec.ts:20 e2e/chromeimport.spec.ts:77`
must show `3 passed`. Then run each migrated spec file by name; any remaining `strict mode violation` is a missed selector; any other failure is another cause (triage separately). For PR B: the new specs fail on origin/build and pass with the fix; also rerun e2e/pr approval specs touched by `.approval` scoping.
