# Onboarding (first-run flow)

Status: design, 2026-10-22, revised after builder check. Builds on the About-you profile (already in `build`: `settings.loop.profile`, `PROFILE_MAX`, plugin `profile`), the apps/tool-policy spec (lives in the `swarm-apps` worktree; `build` does not have it yet), the Pebble avatar (`components/Pebble.tsx`, `lib/bean.ts`), and the providers/settings spec for Settings layout. Reference: Boathouse's landing, meet, computer-demo, jobs onboarding.

Size: medium, about 1.5 to 2.5 engineer-days. Server about 100 lines (settings key, 2 routes, `Transcript.count`, new test file) plus about 40 for the Pebble/BeanRower color change and its test. Renderer about 600 to 800 lines (`Onboarding.tsx` with 5 steps, pure helper modules, `examplePrompts.ts`, CSS, `App.tsx` mount, Settings replay row). Main risk: step 4, because it rides on the Apps connect flow from `swarm-apps`.

## Why

A new owner opens Boathouse and sees an empty chat with one default Bot and no idea what it can do. Boathouse walks the owner from a welcome to a first real task in about a minute, with the avatar reacting along the way. We do the same, in five short screens, and the last one runs real prompts so the first minute ends with the owner seeing the Bot do something.

## Goals

- A first-run flow of **five steps** shown only when the install is new: no owner profile text, one Bot, no conversation yet, and `settings.onboarding.done` not set.
- Step 1 **Welcome to Boathouse**: animated Pebble rowing, one line, **Get started**.
- Step 2 **About you**: name plus two optional basics, saved to the shared About-you profile.
- Step 3 **Meet your first Bot**: name it, pick one of the 8 blade colors, write a one-line role that becomes its instructions.
- Step 4 **Connect apps**: optional cards for whatever the Apps catalog offers (v1: Google). Skip-able as a whole.
- Step 5 **Try it**: three example prompts; one click sends one into the Bot's chat and the flow closes.
- Re-runnable from Settings ("Replay welcome tour"). Replaying never overwrites anything unless the owner types over it.
- About 60 seconds end to end: every field optional except the Bot name (prefilled), no step needs a scroll.
- Reduced motion respected.

## Non-goals (v1)

- A product tour of every page, tooltips, checklists, progress badges.
- Account creation, provider/API-key setup (the providers spec owns that; first-run assumes the server already has a working provider; if not, step 5 shows the providers error inline).
- Creating more than one Bot, crews, routines, skills.
- Importing Chrome logins, Google scopes beyond the Apps connect flow, voice setup.
- Building iMessage or push plugins. Their cards appear only if those plugins show up in the catalog.
- Analytics or "was onboarding completed" telemetry.
- Adding jsdom or React Testing Library to the desktop package.

## Anti-goals

- Blocking the owner: every step has **Skip** (top right) and the whole flow closes on Esc. Skip-all marks onboarding done and leaves defaults untouched.
- Showing the flow to an existing owner after an upgrade (an install with any profile text, any second Bot, or any conversation counts as not new).
- Collecting data the product does not use. No email, phone, address fields. Nothing leaves the machine from this flow except what the owner connects in step 4.
- A connect card that grants anything by itself. Cards only open the existing Apps connect flow, which has its own consent and approval rules.
- Example prompts that send, post, spend or delete anything. They are read-only or draft-only.
- Animation that loops forever on screens the owner is reading (only the Pebble moves) or ignores `prefers-reduced-motion`.
- A second copy of the connect UI inside the overlay.

## Design

### When it shows (server decides, renderer renders)

`GET /api/onboarding` -> `{ show: boolean, done: boolean }`, computed on the server so every client agrees:

```
bots = agents.list().filter(a => a.kind === 'bot')      // rooms ignored
show = !settings.onboarding.done
    && settings.loop.profile.trim() === ''
    && bots.length === 1
    && transcript.count(bots[0].id) === 0
```

`Transcript` (SQLite `entries` table, per-agent `seq`) gains `count(agentId): number` (`SELECT COUNT(*) ... WHERE agent_id = ?`). The default Bot must not be seeded with any entry on first boot (greeting, system note); the builder verifies this and the server test asserts it on a freshly constructed server. If a seed ever has to exist, `count` excludes that kind explicitly rather than weakening the rule.

`POST /api/onboarding/complete` sets `settings.onboarding = { done: true, at: Date.now() }` (idempotent: a second call keeps the first `at`). Skip, finish and Esc all call it. Replay is renderer-only and ignores the `show` rules; there is no reset route in v1.

`settings.ts` gains `onboarding: z.object({ done: z.boolean(), at: z.number().optional() })`, default `{ done: false }`. Existing installs have no key and load with `done: false`; the other rules already exclude them, so there is no migration code.

**Write path (race safety).** `onboarding` is server-owned. `complete` does a server-side read-modify-write of only that key in one synchronous store call, never a client `PUT /api/settings`. `settings.put()` ignores any `onboarding` in the request body and keeps the stored value, so a stale client PUT (profile editor, other window) can neither clear nor set it. Step 2 writes the profile through the normal settings path exactly as the About-you editor does: GET fresh settings immediately before, change only `loop.profile`, PUT. Note the server enforces `PROFILE_MAX` (2000) only in `put()` (the zod cap is 20_000), so the pure compose helper also enforces it client-side.

This is core UI (a first-run surface for the shell), not a plugin. It uses plugin APIs only: profile settings, `PATCH /api/agents/:id`, and the Apps catalog and connect flow. Core files hold no Google or iMessage specifics: step 4 lists cards from `GET /api/apps` whose plugin id is in an allowlist constant `['google','imessage','push']` and whose `state` is not `ready`. A plugin that is not installed has no catalog row, so its card is absent (no dead buttons). If no cards remain, step 4 is skipped silently (Back from step 5 jumps to step 3).

### Desktop UI (`packages/desktop/src/renderer/src/components/onboarding/`)

One full-window overlay component `Onboarding.tsx` mounted by `App.tsx` when `show` is true or when Settings dispatches `openOnboarding`. It owns a `step` state (1..5) and a local `draft`. Layout: centered card, max-width 440 px, Pebble on top (the same big avatar throughout, with a state per step), title, body, primary button at the bottom right, **Back** left, five dots, **Skip** top right. Keyboard: Enter = primary, Esc = skip, focus lands on the first field of each step.

| Step | Pebble state | Content | Primary | Writes |
|---|---|---|---|---|
| 1 Welcome | `PebbleShape` inside a small boat/oars scene, `motion` on, state `working` rowing loop | "Welcome to Boathouse. Your own Bots, on your own computer." | Get started | nothing |
| 2 About you | `thinking` | Name (text). Optional: "Where are you based?", "What do you do?" (one line each). Helper: "Every Bot will know this. Change it anytime in Settings." | Next | `settings.loop.profile` |
| 3 Meet your first Bot | `idle`, eyes open, body takes the chosen color live | Name (default: the Bot's current name), 8 color swatches, "What should it help with?" (one line, placeholder "Keep my inbox and calendar in order") | Next | `PATCH /api/agents/:id` |
| 4 Connect apps | `waiting` | Up to three cards, each: icon, one-line benefit, **Connect** (or "Connected" check). Footer link "Skip for now" | Next | nothing directly |
| 5 Try it | `working` then happy squish on send | Three prompt chips, plus "Or just start chatting" | (chip click) | sends one message |

**Pebble color.** `Pebble`, `PebbleShape` and `BeanRower` currently take `agent: {id?, name?}` and derive the blade from the id via `deriveBlade`. They gain an optional `color?: string`. Rule, in one pure function in `lib/bean.ts`, `bladeFor(agent)`: if `agent.color` is one of the 8 palette hexes and is not the default `#8b8b8b`, use it; otherwise `deriveBlade(agent.id)`. So existing Bots (default `#8b8b8b`) keep their old derived color, and a Bot whose owner picked a color shows it everywhere. All call sites (Sidebar, Switcher, BeanRower, onboarding) pass `color`. Step 1 uses the existing `BeanRower` at large size; do not write a second avatar.

Reduced motion: under `prefers-reduced-motion: reduce` the rowing loop and transitions are off, the Pebble shows its static pose for the step's state, and step changes are instant. The overlay reads the media query once through a tiny `useReducedMotion()` hook and passes a plain boolean to everything else; CSS uses the existing `@media (prefers-reduced-motion: reduce)` blocks in `styles.css` as the pattern.

### Pure modules (all logic lives here, so it is unit-testable)

In `components/onboarding/` (no React, no DOM):

- `profile.ts`: `parseProfile(text) -> {name, basedIn, does, rest}` and `composeProfile({name,basedIn,does,rest}) -> string`. Three line prefixes (`Name:`, `Based in:`, `Does:`), any other lines kept verbatim below. Rejects fields over 300 chars and totals over `PROFILE_MAX`.
- `botPatch.ts`: `buildBotPatch(current, draft) -> Partial<{name,color,instructions}>`, only changed fields; role becomes `Your job: <role>` (trimmed, 200 max); empty role omits `instructions`; name 1..40 non-blank.
- `steps.ts`: `nextStep(step, ctx)` / `prevStep(step, ctx)` with step-4 skipping when there are no cards.
- `apps.ts`: `onboardingCards(rows)` (allowlist filter, `state !== 'ready'`), `connectedIds(rows)` (`state === 'ready'`).
- `examplePrompts.ts`: constants plus `chipsFor(connected: Set<string>) -> string[]` (always exactly three).

### Step details

**2 About you.** Fields compose into profile text, one line each, only non-empty ones:

```
Name: Nate
Based in: Lisbon
Does: product designer
```

Limits as in `profile.ts`. On replay the fields prefill from `parseProfile`; extra lines are kept; the step never deletes owner text. If nothing is typed, nothing is written.

**3 Meet your first Bot.** `PATCH /api/agents/:id` with `buildBotPatch` output; if the patch is empty, no request. Next is disabled while the name is blank. Replay prefills from the current default Bot and writes only changed fields.

**4 Connect apps.** "Connected" means the catalog row's `state === 'ready'` (`AppRow.state` is `'ready' | 'needs_connection' | 'error' | 'needs_review'`). The connect UI is plugin-defined (`api.connectApp(id, body)` returns a `ConnectStep`) and lives in the Apps page / `AppDetail`; the overlay does not embed it. **Connect** therefore deep-links: it hides the overlay (state kept in memory at step 4, not completed), navigates to the Apps page with that app opened, and shows a small "Continue welcome tour" pill that restores the overlay at step 4. Back in the overlay the catalog is refetched immediately and polled every 2 s while step 4 is visible (stop on leave), so the card flips to "Connected" once `state === 'ready'`. If an app row is in `error` or `needs_review`, the card shows "Needs attention" and the same deep-link. Card copy:
- Google: "Mail, calendar and files. The Bot asks before it sends anything."
- iMessage (only if a catalog row exists): "Read and reply to texts from your Mac. Sends wait for your OK." Daemon requirements are the plugin's business and surface through its row `state`; the overlay has no daemon-status logic.
- Phone notifications (only if a catalog row exists): "Get a push when the Bot needs you."
Nothing here is pre-checked or auto-enabled.

**5 Try it.** Three chips from `chipsFor(connected)`:

- Always: "What can you help me with?" (no tools; safe)
- If Google is connected: "What's on my calendar today, and anything urgent in my inbox?" (read-only); otherwise "Plan a 3-day trip to Lisbon and save it as a doc." (docs plugin)
- If iMessage is connected: "Summarize my unread texts." (read-only); otherwise "Make a chart of how I might split a 3000 euro budget." (canvas plugin)

Clicking a chip: call the shared `sendMessage(agentId, text)` helper (extracted from the Composer's send path if it is not already exported; the Composer then uses the same helper, with no session-id, image or mode state carried by the overlay), then `complete`, close the overlay, and select the Bot's chat through the existing agent-selection context so the run is visible (side panel opens by existing rules if a doc/canvas appears). "Or just start chatting" calls `complete` and closes. Prompts are constants in `examplePrompts.ts`.

### Settings re-run

Settings -> General gets a row "Welcome tour" with button **Replay**. It dispatches `openOnboarding` and opens the overlay at step 1 in replay mode (prefilled from current values, nothing deleted, final step's chips still available). Finishing replay calls `complete`, which is a no-op when already done.

### Security

- No new secrets, tokens or credentials are handled. Step 4 never sees OAuth tokens; it only reads connection state.
- Profile text is owner-authored and goes through the existing settings validation (length caps, no HTML rendering: shown as plain text).
- Example prompts are fixed strings, not model- or network-derived, so no prompt injection path is added. Anything they trigger runs under the normal tool policy and approval rules (reads allowed per policy; no sends).
- `GET/POST /api/onboarding*` use the same auth as other `/api` routes. The `onboarding` key cannot be set through `PUT /api/settings`.
- The overlay makes no network calls other than the endpoints above, `GET /api/apps`, and the normal send path.

## Tests

The desktop `test` script is `tsx --test src/test/*.test.ts` (plain node, no DOM). No new devDependencies: all logic is in the pure modules above and tested there; the overlay itself is thin glue verified manually. Fakes only: no real network, OAuth, daemon or OS side effects.

- **Server `onboarding.test.ts`** (fake settings store, in-memory db):
  - `show` is true for a fresh install (empty profile, one bot, `count === 0`, no flag).
  - `show` is false when: profile non-empty; a second bot exists; the default Bot has any transcript entry; `onboarding.done` is true. Each condition alone flips it. A room does not count as a bot.
  - A freshly constructed server's default Bot has `count === 0` (no seed entry).
  - `Transcript.count` returns 0 for an empty agent and the right number per agent.
  - `complete` sets `done` and `at`; calling twice keeps the first `at`; `show` is false afterwards; an old settings blob without `onboarding` loads with `done: false`; settings validation rejects non-boolean `done`.
  - `PUT /api/settings` with a stale body (`onboarding` missing or `done: false`) does not change stored `onboarding`.
- **Desktop pure-logic tests** (`src/test/`):
  - `profile.test.ts`: compose empty -> empty string; three fields -> three lines; parse round-trip; extra lines preserved; field over 300 and total over `PROFILE_MAX` rejected.
  - `botPatch.test.ts`: only changed fields; blank name invalid, 41 chars invalid; color is a palette hex; empty role omits `instructions`; role becomes `Your job: <role>` and is capped at 200.
  - `steps.test.ts`: forward/back through all five; step 4 skipped when there are no cards (both directions).
  - `apps.test.ts` (fake catalog rows): only allowlisted ids that are not `ready` become cards; `ready` rows count as connected; `error`/`needs_review` rows still show a card; unknown ids are ignored.
  - `examplePrompts.test.ts`: `chipsFor` returns exactly three chips for all four combinations of google/imessage, using fake catalog entries (iMessage does not exist yet); no chip contains send/post/delete verbs.
  - `bean.test.ts` (extended): `bladeFor` uses a palette `color`, falls back to `deriveBlade(id)` for `#8b8b8b`, for non-palette values and when color is missing.
- **Cleanliness test** (existing core-vs-plugin check) still passes: no Google/iMessage specifics in core onboarding files beyond the id allowlist.

### Manual / screenshot verification

- [ ] Fresh data dir: launch the app, overlay appears. Screenshot step 1 (rowing Pebble), 2, 3 (with a non-default color), 4 (with and without Google connected), 5.
- [ ] Run the whole flow with a stopwatch: finishes under 60 seconds with typing.
- [ ] After step 3, the Sidebar and Switcher show the Bot with the chosen name and color; the Bot's chat uses the new instructions (ask "what is your job?"). Existing Bots keep their old color.
- [ ] Step 2 text appears in Settings -> About you.
- [ ] Click Connect on the Google card: the Apps page opens on Google, the "Continue welcome tour" pill returns to step 4, the card shows "Connected".
- [ ] Click a chip: the message sends, the overlay closes, the Bot's chat is focused and answers with real data (or a doc/canvas opens beside the chat).
- [ ] Restart the app: overlay does not return. Settings -> Replay opens it again, prefilled.
- [ ] Skip at each step (button and Esc): no overlay on next launch; defaults unchanged.
- [ ] macOS Reduce Motion on: Pebble is still, no transitions. Screenshot step 1.
- [ ] Narrow window (about 600 px wide): every step fits without scrolling; tab order is sensible; VoiceOver reads step title and buttons.

## Decided by Claude (owner may override)

- Five steps exactly as requested; the Welcome step has no input so the 60-second budget holds.
- Only the Bot name is required; everything else is skippable.
- Profile is stored as three plain "Label: value" lines in `settings.loop.profile`, no separate profile schema.
- The role line is stored as `Your job: ...` in the Bot's instructions rather than a new field.
- Color is stored as the existing palette hex in the agent's `color`; Pebble honours it unless it is the default gray.
- Example prompts adapt to what is connected and never include a send or write action.
- "Skip" completes onboarding permanently; only Settings -> Replay brings it back.
- Overlay is core UI that reads the Apps catalog by plugin id, not a plugin itself.
- Tests are pure-logic only; no jsdom.

## Depends on

- Already in `build`: `settings.loop.profile` and `PROFILE_MAX`, `Pebble`, `BeanRower`, `lib/bean.ts` palette, `PATCH /api/agents/:id`, settings store.
- swarm/apps (via the `swarm-integration` branch): `GET /api/apps` catalog (`AppRow.state`), `api.apps`, `api.connectApp`, the Apps page / `AppDetail`, and tool policy. **Build base: `swarm-integration`**, not `build`, because `build` lacks `/api/apps` and the Apps components. Implementation starts once swarm-apps is merged there; touch `settings.ts`, protocol and `Settings.tsx` minimally to avoid merge conflicts.
- Optional: iMessage and push plugins (neither exists in any worktree today; cards appear only if their catalog rows exist).

## Left to the builder

- Exact copy, spacing and the boat/oars drawing, as long as it reuses the Pebble and rower assets.
- Transition style between steps (a simple fade or slide is fine; none under reduced motion).
- File split inside `components/onboarding/` beyond the pure modules named above, and the name of the Settings event.
- How the Settings replay button reaches the overlay (context method or custom event) and how the Apps page opens on a given app.

## Decisions from the builder check

1. **Renderer tests**: no jsdom or testing-library. Logic is extracted into pure `.ts` modules (profile, botPatch, steps, apps, examplePrompts, `bladeFor`) tested with `tsx --test`; the UI gets the manual/screenshot checklist. The old "Renderer component tests" section is removed.
2. **"Connected" and connect flow**: connected means `AppRow.state === 'ready'`. Connect deep-links to the Apps page (overlay hides, resumes at step 4 via a pill, catalog refetched and polled every 2 s on step 4). The overlay does not embed the connect UI and does not assume a `connectApp(id)` that opens its own sheet.
3. **Plugins that do not exist**: v1 ships with Google as the only card in practice; iMessage and push cards appear only if catalog rows exist. Zero cards skips step 4 silently. The "needs the Mac helper" daemon card is dropped (no daemon-status source; the plugin's row state covers it). Chip matrix is tested with fake catalog entries.
4. **Base branch**: build on `swarm-integration` after swarm-apps lands; do not wait on `build`.
5. **Types and Pebble color**: filter is `kind === 'bot'` (rooms ignored). Pebble/BeanRower gain optional `color`; `bladeFor` honours it only when it is a palette hex other than the default `#8b8b8b`, so existing Bots keep their derived color. Call sites (Sidebar, Switcher, BeanRower) and `bean.test.ts` are updated.
6. **Transcript count**: add `Transcript.count(agentId)`. The default Bot must have no seeded entry; a server test asserts it, and any future seed must be excluded in `count` by kind.
7. **Settings write path**: `onboarding` is server-owned, written only by `POST /api/onboarding/complete` as a server-side single-key update; `PUT /api/settings` ignores and preserves it. Profile writes use fresh-GET then PUT like the About-you editor.
8. **Send path**: use a shared `sendMessage(agentId, text)` helper extracted from the Composer if not exported (Composer reuses it); the overlay focuses the Bot's chat through the existing agent-selection context.

Contradictions fixed: `kind === 'agent'` -> `'bot'`; "Connected" status -> `state === 'ready'`; `connectApp(id)` opens its own sheet -> deep-link; google/imessage/push assumed present -> only google exists, others optional; renderer component tests -> pure-logic tests; apps spec dependency -> lives in `swarm-apps`, build base is `swarm-integration`; Pebble "honours color" -> concrete `bladeFor` rule and signature change; `ui-profile` branch dependency -> already in `build`, with `PROFILE_MAX` enforced only in `put()` so the helper enforces it too.
