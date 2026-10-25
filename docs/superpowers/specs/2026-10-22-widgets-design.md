# Widgets (interactive cards): core framework + Google widgets

Status: design, 2026-10-22. Builds on the plugin hooks, `2026-10-21-apps-google-mcp-design.md` (Google plugin, tool policy, outbox send hold) and the canvas design (an entry kind plus a desktop renderer).

Size: large, about 2500-3500 LOC across ~35 files (protocol kind + server framework ~600 including the `loop.ts` tool-pipeline extraction; Google widgets, tool changes and `calendar_rsvp` ~700; desktop registry, kit, frame and 8 renderers ~1000; tests ~900). The framework alone, without Google, is about 1200 LOC. Critical path: merge the swarm branches, then the `runOwnerTool` extraction.

## Why

Today every tool result is text or a bare tool card. When the Bot shows an email, an event or a task list, the owner reads prose and types "archive it". Boathouse posts interactive cards instead (`respondToWidget`): the owner sees the thing and taps. Widgets must be generic (any plugin), not a Google special case, and must never become a way around approvals.

Success looks like this:

- "What's on my plate today?" shows a compact agenda card and a task card. The owner ticks a task off, with no typing.
- "Anything from Sam?" shows email cards with Reply, Archive and Open. Reply opens a draft card. Send puts it in the 90 s outbox hold.
- The same turn on iMessage or Telegram reads as plain text.

## Goals

- **Core framework.**
  - A new entry kind `widget`.
  - A manifest field `widgets` where a plugin declares its types and their actions.
  - A tool helper to post a widget.
  - `POST /api/widgets/:entryId/action`.
  - A desktop renderer registry, one folder per plugin.
- **Google widgets:** `google.email`, `google.thread`, `google.draft`, `google.event`, `google.agenda`, `google.tasks`.
- **Generic widgets:** `core.confirm` and `core.choice`, with the core tool `ask_owner`.
- Compact, token-based, light and dark, keyboard accessible.
- Every widget carries a text `fallback`, which non-desktop surfaces and the model's history use.

## Non-goals (v1)

- Plugin-supplied HTML, iframes or scripts. Renderers ship with the desktop app.
- Third-party (MCP) widgets. MCP results stay text.
- Live-updating widgets that poll the source (a stale card says so, see Staleness).
- Drag and drop, inline compose with rich text, and widgets inside canvas or docs.
- A widget designer or a JSON-schema UI language.
- Widgets for iMessage, vault, triggers, live view, Chrome import, files or PDFs. Those plugins declare their own `widgets` against this contract in their own specs (see Scope).

## Anti-goals

- A button that does something the same tool would not be allowed to do from the model: blocked tools stay blocked, outbound tools still have a stop.
- The client choosing ids, recipients or targets. The server uses what it stored in the widget.
- Email or calendar text rendered as HTML, markdown links or auto-opened URLs.
- Tokens, raw API payloads or full email bodies in widget data.

## Design

### Protocol (`packages/protocol`)

```ts
export type WidgetState = 'active' | 'done' | 'failed'
// added to EntryBody
| { kind: 'widget'; pluginId: string; type: string        // type is namespaced: 'google.email', 'core.confirm'
    data: unknown                                           // JSON, <= 16 KB, validated by the owning plugin
    fallback: string                                        // plain text, <= 600 chars
    state: WidgetState; note?: string                       // note: "Archived", "Queued, sends in 90 s", error text
    toolUseId?: string }
// AuthorizedBy (packages/protocol) gains 'owner': a direct click on a widget. The daemon permission types and the audit schema accept it.
export interface WidgetActionRequest { action: string; input?: Record<string, unknown> }
export interface WidgetActionResponse { entry: Entry }      // the updated widget entry
```

The entry store already updates in place and pushes SSE on the `entry` channel, so widgets need no new channel.

### Server

- **Manifest field** (next to `routes`, `guide`):
  ```ts
  widgets?: Record<string /* type */, {
    /** Throws on bad data. Called on post and again on every action (data was stored, but never trust it blindly). */
    parse(data: unknown): unknown
    actions: Record<string /* action name */, WidgetAction>
  }>
  interface WidgetAction {
    /** Optional: the declared owner input. Anything else the client sends is dropped. */
    input?: Record<string, { type: 'string' | 'boolean'; max?: number; enum?: string[] }>
    /** Tool to run. Name must be one of this plugin's tools. Policy, approvals and audit apply. */
    tool?: string
    /** Builds the tool input from the STORED data plus validated owner input. Never from raw client input. */
    toInput?(data: any, input: Record<string, unknown>): Record<string, unknown>
    /** Custom handler when no single tool fits (save/send a draft, answer a choice). Gets `ctx.runTool(name, input)`, which is `runOwnerTool` below, so it never bypasses policy. Returns a patch for the entry. */
    run?(ctx: Ctx, w: WidgetEntry, input: Record<string, unknown>): Promise<{ data?: unknown; state?: WidgetState; note?: string }>
    /** After success: set state/note, or let `run` decide. */
    done?: { state: WidgetState; note: string }
    /** Destructive or external: the card asks for a second click ("Archive?"). Server does not require it; the UI does. */
    confirm?: boolean
  }
  ```
- **Posting.** `ToolCtx.widget(type, data, fallback): string` (new on `ToolCtx` in `tools/types.ts`; the manifest `widgets` field is new in `plugins/types.ts` and the registry; both are part of this work):
  - It checks that `type` is declared by the calling tool's plugin and runs `parse`.
  - It adds the entry through `ctx.tx.add` and returns the `entryId`.
  - It does nothing on `turn.quiet` turns (subagents, heartbeats). The tool's text result is unchanged and is always what the model sees.
  - A tool may post up to 5 widgets per call. Extra items are summarised in the text result only.
  - Limit: 16 KB of `data` per widget. Over the limit, the post is dropped and the tool result still returns.
- **Action route** (core, behind owner auth): `POST /api/widgets/:entryId/action {action, input?}`.
  1. Load the entry (404 if it is not a widget). Look up the plugin and the widget type (404 if the plugin is no longer enabled for that agent: the card shows "App is off").
  2. Reject if `state !== 'active'` or another action on the same entry is in flight (409). Actions are therefore idempotent in effect: a double click cannot send twice.
  3. Validate `input` against the action's `input` declaration. Drop unknown keys.
  4. Re-run `parse` on the stored data. Build the tool input with `toInput(storedData, input)`.
  5. Run the tool with `runOwnerTool` (see below), `source: 'widget'`, `authorizedBy: 'owner'`:
     - Tool policy `block` is checked before the tool runs and the route answers 403 ("Blocked in Apps"). (Inside a turn the same check returns an error string to the model; the route maps it to 403.)
     - Policy `ask` and the taint guard are satisfied by the click itself, because the owner is the actor. This is the only place the click replaces an approval card.
     - Outbound tools keep their own stop: `gmail_send` goes to the outbox hold (90 s, Cancel). `calendar_rsvp` is `confirm: true`, so the card needs two clicks. (Calendar writes with attendees get no widget actions, so no rule is needed.)
     - The audit log gets `widget_action {entryId, plugin, type, action, tool}` and never the input values.
  6. Apply `done` or the `run` patch with `ctx.tx.update`, and return the updated entry. On a thrown error: `state` stays `active`, `note` is set to the short error, and the response is a 4xx/5xx with the message.
- **`runOwnerTool` (core refactor of `loop.ts`).** Today `runTool` is private and needs a `ConversationOpts`/snapshot/guard/`TurnState`. Extract its policy lookup, audit write, taint hook and `tool_call` entry into `runOwnerTool(deps, {agentId, plugin, tool, input, source, authorizedBy})` in a new `toolpipeline.ts`. `loop.ts` `runTool` calls it, so there is one pipeline, not a copy. It builds a synthetic `ToolCtx` for the owner's agent, enforces `block`, skips the taint guard and `ask` when `authorizedBy: 'owner'`, writes a `tool_call` entry and returns the tool result. It does not call `def.run` directly from the route. Existing `loop.ts` tests must pass unchanged; add the new tests below.
- **Staleness.** Each widget has `createdAt`. Actions that need a live object (`archive`, `rsvp`, `toggle`) re-read it first through the tool and fail cleanly with "That message is gone" or similar. Cards older than 24 h show a small "as of <time>" label in the footer.
- **Core tool `ask_owner`** (core plugin; hot): `ask_owner {title, body?, options?: {id, label}[], confirm?: {label}}`.
  - It posts `core.choice` (2 to 6 options) or `core.confirm`.
  - It returns "Asked; the answer arrives as the next message." The turn ends normally.
  - The action `answer` (custom `run`) validates the option id against the stored options, marks the card `done` with the choice as the note, then sends a normal prompt to the agent: `[Answered "<title>"] <label>`. It uses the existing send-prompt path (`ctx.loop.sendPrompt`), with the agent and session stored on the widget entry, `initiator: 'owner'`, surface `desktop`; a busy agent queues it. If that session no longer exists, the action answers 409 "Conversation closed" and the card stays active. This keeps room and subagent transcripts correct: the answer goes where the question was asked.
  - This is the only widget action that starts a model turn.
- **Mac/daemon side:** none.

### Desktop (`packages/desktop/src/renderer/src`)

- **Registry.** `widgets/index.ts` loads every `widgets/<plugin>/index.ts` with `import.meta.glob('./*/index.ts', { eager: true })`. Each folder exports `renderers: Record<string, FC<WidgetProps>>` keyed by widget type. Adding a plugin's widgets is one folder, no edit elsewhere.
  ```ts
  interface WidgetProps {
    data: any; state: WidgetState; note?: string; createdAt: number
    act(action: string, input?: Record<string, unknown>): Promise<void>  // posts to the route, shows busy and errors
  }
  ```
- **Dispatch.** `EntryView` renders `kind: 'widget'` through `WidgetFrame`. The frame is shared and owns:
  - the busy state;
  - the error line;
  - the done and failed note;
  - the "as of" footer;
  - the unknown-type case, where the frame renders `fallback` as plain text, so an old client never breaks.
- **Kit** (`widgets/kit.tsx`, used by every renderer so cards look alike): `Card`, `Row`, `Meta`, `Chip`, `Actions`, `ActionButton` (supports `confirm`, which turns the label into "Archive?" for 4 s), `Avatar` (Pebble-style initial). All use the existing tokens (`--surface-2`, `--border`, `--radius-lg`, `--s-*`, `--fs-1`) and need no new colours.
- **Look.**
  - One card is at most about 360 px wide, left-aligned in the transcript.
  - One to three lines of content plus a single row of small actions.
  - 13 px text and a quiet border, with no shadow.
  - `done` dims the card and replaces the actions with the note (with a check icon). `failed` shows the note in `--bad`.
  - Adjacent widgets from one tool call stack with 4 px gaps and share one rounded outline.
  - Focus rings, buttons as real `<button>` elements, and the card as a `role="group"` with an `aria-label` taken from the fallback's first line.
- **Safe content.** All strings render as text nodes. "Open" calls a new IPC `desktop:openWidgetUrl` (preload `window.api.openWidgetUrl`), which accepts only `https:` URLs on `mail.google.com`, `calendar.google.com`, `docs.google.com` and `drive.google.com`, checked in main. It is separate from the existing `openExternalSafe` in `window.ts` (http/https/mailto, used for link navigation), which stays as is. The URL comes from stored data.

### Google widgets (`plugins/google/widgets.ts`, `widgets/google/*`)

All data is trimmed. Snippets are capped at 200 chars, lists carry counts, and no bodies except a draft's own body (20 KB cap, kept out of the 16 KB budget by truncating the preview at 4 KB and storing the full body in the outbox collection, see `google.draft`).

| Type | Data | Card | Actions |
|---|---|---|---|
| `google.email` | `{id, threadId, from:{name,email}, subject, snippet, date, unread, url}` | Avatar, sender, subject (bold if unread), snippet (2 lines), relative date | **Reply**: `reply {body}`, via `gmail_draft`; posts a `google.draft` card, the email card stays active. **Archive**: `gmail_modify {archive}`; `done`, "Archived". **Open**: client only. |
| `google.thread` | `{threadId, subject, count, messages:[{id,from,date,snippet}] (last 5), url}` | Subject, count, collapsed list of the last 5 | **Reply** and **Archive** as above, **Open**. |
| `google.draft` | `{draftId, to[], subject, body (preview), threadId?, replyToId?}` | To, subject, body in a small textarea (editable) | **Save** `save {to?, subject?, body}`: custom `run`, updates the stored draft and the card. **Send**: `gmail_send` from the stored draft; `confirm: true`; result is the existing outbox card ("Sends in 90 s, Cancel"); this draft card becomes `done`, "Queued". **Discard**: `done`, "Discarded". |
| `google.event` | `{id, calendarId, title, start, end, allDay, location?, attendees:[{name?,email,status}] (max 10), myResponse?, organizerIsMe, url}` | Time range (owner's zone), title, place, attendee avatars with a +N | **Yes / Maybe / No**: `rsvp {response}`, via `calendar_rsvp`, shown only when the owner is an invitee and not the organizer; `confirm: true` (it emails the organizer). **Open**: client only. |
| `google.agenda` | `{date, events:[{id,title,start,end,allDay,location?,url}] (max 30), freeMinutes?}` | Date header, rows with time and title, a thin bar for free time | Row click: **Open** (client only). No server actions. |
| `google.tasks` | `{listId, title, tasks:[{id,title,due?,done}] (max 30)}` | Checkbox rows, due date chip, done rows struck through | **Toggle** `toggle {taskId, done}`: the `taskId` must be in the stored list; runs `tasks_complete` or `tasks_update`; patches that row in place and the card stays `active`. |

- **Data comes from the raw API response, inside the tool.** The model-facing text of every tool is unchanged (`evOut` keeps emitting attendee emails as strings). Each tool builds widget data from the response it already fetched, requesting the extra fields it needs (`gmail`: `snippet`, `From`, `labelIds` for unread; `calendar`: attendee `responseStatus`, `self`, `organizer.self`; `tasks`: see below). No separate API calls from widgets.
- **`tasks_list`.** It requests `showCompleted: true, showHidden: true` (max 30) so the card has done flags and can re-open a task. The text result still lists open tasks only. `toggle` runs `tasks_complete` for done and `tasks_update {status:'needsAction'}` for re-open.
- **Which tools post what** (cards are for the owner, text is for the model):
  - `gmail_search`: up to 5 `google.email` cards.
  - `gmail_read`: one `google.email` card, or `google.thread` for a thread.
  - `gmail_draft`: `google.draft`.
  - `calendar_events`: one `google.agenda`. A single event lookup: `google.event`.
  - `calendar_create`: `google.event` (so the owner sees what was made).
  - `tasks_list`: `google.tasks`.
  - `gmail_send`: no widget of its own, the existing outbox card.
- **New small tool `calendar_rsvp {id, response, calendarId?}`.**
  - It patches the owner's attendee status.
  - It is outbound with default policy Ask, because it notifies the organizer.
  - It is not in the spec in `2026-10-21-apps-google-mcp-design.md`, so it is added to the Google plugin as part of this work.
- **`google.draft` storage.** `gmail_draft` keeps creating the real Gmail draft (it returns `{draftId}` to the model as today) and now also writes `google_drafts` (`{id: draftId, to, subject, body, threadId}`, body 20 KB cap), so the card can edit and send it.
  - `save`: custom `run`; updates `google_drafts` and the Gmail draft (`drafts.update`); the card preview is truncated at 4 KB.
  - `send`: custom `run`, `confirm: true`. It checks `gmail_send` policy (block gives 403), then calls `holdSend` with the stored fields (not `gmail_send`, which takes to/subject/body and has no draft id), then deletes the Gmail draft best-effort so it is not orphaned or duplicated. The existing outbox card appears; this card becomes `done`, "Queued".
  - `discard`: deletes the Gmail draft best-effort and the `google_drafts` row; `done`, "Discarded".
  - Nothing here takes `to` or `body` from the client except `save`'s declared fields.
- **Policy interplay.** If the owner has set `gmail_send` to Block, the Send button is hidden and the card says "Sending is turned off in Apps". The desktop learns this from `GET /api/apps` tool policies, already loaded by the Apps page.
- **Disconnect.** `purgeSource('google')` removes `google_drafts`. Existing widget entries stay as history but their actions answer "Google is disconnected".

### Degradation to other surfaces

Anything that renders entries as text (iMessage, Telegram, voice, the Mac menu, notifications) uses `fallback`:

- `google.email`: `Email from Sam Lee: "Lunch Friday?" (Tue 9:41)`.
- `google.agenda`: `Today: 9:00 Standup; 13:00 Lunch with Sam; 16:30 Dentist`.
- `google.tasks`: `Tasks: [ ] Call the bank; [x] Send invoice`.
- `core.choice`: `<title>: A / B / C. Reply with your pick.`

A pure helper `entryText(entry)` (protocol package) returns `fallback` for widget entries and is the only thing text surfaces call. The iMessage, Telegram and voice surfaces are separate specs and not in `build` yet, so they adopt `entryText` when they land; here it is tested directly.

A reply on those surfaces is a normal message, and the Bot handles it as text.

## Constraints

- No new dependencies. Terse repo style. Strict TypeScript. `node:test` everywhere (the desktop package runs `tsx --test src/test/*.test.ts`; there is no DOM or snapshot tooling).
- `widget.data` is never fed to the model as instructions. Model history holds only the tool's text result.
- Secrets never enter widget data, the route, logs or the renderer.
- The route sits behind the existing owner auth. Remote (Tailscale) servers behave the same as local ones.

## Tests

Server (`node:test`, fake `fetch` and fake clock, no network):

- **Post path.**
  - `ToolCtx.widget` rejects an undeclared type and bad data.
  - It drops widgets over 16 KB.
  - It does nothing on quiet turns.
  - It caps at 5 per call.
- **Action route.** Table tests for:
  - 404 for an unknown entry, a non-widget entry or an undeclared action.
  - 409 when the state is not `active`, and 409 on two concurrent clicks. The second click must not run the tool.
  - Unknown input keys are dropped. An over-long string is rejected.
  - `toInput` receives stored data. A client-supplied `id` or `to` is ignored (assert the fake Gmail saw the stored id).
  - Tool policy `block` returns 403 and the tool never runs. `runOwnerTool` writes the `tool_call` entry and audit row with `authorizedBy: 'owner'`, and `loop.ts` `runTool` still passes its existing tests through the extracted pipeline.
  - Policy `ask` plus a tainted turn does not block a click (the owner is the actor).
  - The audit row exists and holds no input values.
  - A tool error leaves the card `active` with a note.
  - A disabled plugin gives the "App is off" response.
- **Google.**
  - `archive` calls `gmail_modify` with the stored id.
  - `gmail_draft` writes `google_drafts`; `save` updates the stored row and the fake Gmail draft; `discard` and `send` delete the fake Gmail draft.
  - `google.draft` `save` then `send` queues the outbox hold with the saved body, the draft card becomes `done`, and nothing is sent before 90 s (fake clock). A second `send` returns 409.
  - `rsvp` is refused for the organizer and sends the right status.
  - `toggle` refuses a `taskId` outside the stored list and patches only that row.
  - `tasks_list` card shows done rows; `toggle` re-opens a done task; the model text lists open tasks only.
  - Event widget data has `status`, `myResponse` and `organizerIsMe` from the fake API, while the text result is byte-identical to before.
  - The `fallback` of each type is within 600 chars and holds no HTML.
  - Tool-to-widget mapping: `gmail_search` posts at most 5 cards, `calendar_events` posts one agenda, and text results are unchanged.
- **`entryText`.** Returns `fallback` for each widget type; unchanged for other kinds.
- **`ask_owner`.**
  - `choice` rejects an option id that was not stored.
  - It marks the card `done` and sends exactly one prompt `[Answered ...]` through the send-prompt path (fake).
  - A busy agent queues the prompt.
- **Protocol.** The entry round-trips through the store and SSE with `kind: 'widget'`, and `updateEntry` bumps `updatedSeq`.

Desktop (`node:test` under `tsx`; renderers are tested with `react-dom/server` `renderToStaticMarkup` and a fake `act`, interaction logic is tested as pure functions exported from `kit.tsx`, e.g. a `confirmStep(state, now)` reducer; no jsdom, no snapshots):

- Each renderer renders from fixture data: no data, an empty list, the maximum list, very long strings (truncate, no overflow) and RTL or emoji text.
- Strings with `<script>` and `javascript:` URLs render as text and never produce a link or an `openExternal` call. `openExternal` rejects non-allowlisted hosts (main-process unit test).
- The confirm reducer needs two activations and resets after 4 s (fake clock). The busy guard ignores a second activation.
- An unknown type renders `fallback`.
- `done` and `failed` states hide actions and show the note.
- Themes: a grep test over `widgets/**` finds no hard-coded `#` hex colours (tokens only); light and dark are checked in the manual list.

Manual / screenshot checklist (run the real app against the fake Google server):

1. An email card, with long subject, no snippet, unread and read: screenshot in light and dark.
2. Reply, edit the body, Save, Send: the Send button asks twice, an outbox card appears, Cancel within 90 s works, nothing is sent.
3. Archive from a card: the card becomes "Archived" and the message leaves the inbox in the fake.
4. Agenda with an all-day event, a back-to-back pair and an empty day.
5. Event RSVP as invitee (buttons shown) and as organizer (hidden).
6. Task list: tick a task, then reload the app. The state persists.
7. `ask_owner` choice: pick one, and the Bot continues with the answer.
8. Set `gmail_send` to Block in Apps: the Send button is gone.
9. Narrow the window to 420 px: the cards do not scroll horizontally.
10. Keyboard only: Tab through the actions, and Enter/Space activate them.
11. The same turn through the iMessage/Telegram text path shows the fallbacks.
12. Disconnect Google: old cards answer "Google is disconnected".

## Decided by Claude (owner may override)

- A click replaces the approval card for non-outbound tools (the owner is the actor), but outbound actions keep the outbox hold or a second click. Override: always show an approval card.
- Widgets are the owner's view only. The model sees the tool's text and never widget data.
- The renderer registry is built in. No plugin-delivered UI code in v1.
- `gmail_search` posts at most 5 cards, not a list widget. Override: a single `google.inbox` list.
- `ask_owner` answers come back as a normal user message, not a hidden channel.
- `calendar_rsvp` is added as a new outbound Google tool.
- Out-of-turn tools run through one extracted `runOwnerTool`, not `def.run` directly and not a duplicate pipeline.
- New `AuthorizedBy` value `'owner'` (not `'user'`).
- `gmail_draft` writes `google_drafts` and keeps the real Gmail draft; Send uses `holdSend` and deletes the Gmail draft.
- Widget data is built from raw API responses inside tools; model text unchanged.
- Stricter `desktop:openWidgetUrl` IPC rather than loosening `openExternalSafe`.
- 16 KB per widget, 5 widgets per call, 24 h staleness label.

## Depends on

- **Base branch.** `build` lacks the Google plugin, tool policy, outbox, `/api/apps` and `outbox` entry kind. Build step 0: merge `swarm/apps` into `build`, then `swarm/files`, `swarm/crew` and `swarm/providers` (all touch protocol `EntryBody` and `EntryView`; widget kind and dispatch are additive and rebase last). Core framework work (protocol kind, manifest field, route, `runOwnerTool`, `core.*` widgets, `ask_owner`) does not need the merge and can start at once; Google widgets, policy 403 for Google tools and the Block-hides-Send behaviour need `swarm/apps`.
- `swarm/apps`: the Google plugin and its tools (`gmail_*`, `calendar_*`, `tasks_*`), the outbox (`holdSend`, the `outbox` entry kind, `/api/apps/google/outbox/:id/cancel`), the tool policy map, `GET /api/apps` and `PUT /api/apps/:id/tools/:tool`.
- Core: `ctx.tx.add/update`, the tool pipeline in `loop.ts` (refactored here), the send-prompt path and the entry SSE channel.
- `swarm/providers`: nothing, except that `secrets.ts` is untouched here.

## Scope: other plugins and viewers

This spec ships the framework, `core.*` and `google.*` widgets. The owner's wider ask (each plugin has widgets, rich viewers, onboarding) is met by contract, not by building everything here:

- Every plugin adds `widgets/<plugin>/` (desktop) and a manifest `widgets` entry. Owed by their own specs: iMessage (thread, bubbles, draft; see the imessage spec, which already points here), vault (secret-request card, never shows values), triggers (trigger created/fired card), live view (session card with Open), Chrome import (import result card).
- Rich viewers (PDF, files, uploads) belong to the viewers-uploads spec. Widgets never render files; a widget that references a file offers an **Open** action that calls that spec's `Viewer` component, which is the single shared viewer. Neither spec builds a second renderer.
- Onboarding steps belong to the onboarding spec, which can post `core.confirm`/`core.choice` cards through `ask_owner`-style helpers; no widget logic for onboarding lives here.

## Decisions from the builder check

1. **Running a tool from a click.** Extract `runOwnerTool` from `loop.ts` `runTool` (policy, audit, taint, `tool_call` entry) into `toolpipeline.ts`; `runTool` and the widget route both use it. Not a direct `def.run` with a synthetic ctx, because that skips policy and audit. This is the biggest risk; do it first, with existing loop tests unchanged.
2. **`google.draft`.** Yes: `gmail_draft` also writes `google_drafts`; Save updates both; Send checks `gmail_send` policy, calls `holdSend` with stored fields (custom `run`, not `toInput`), and deletes the Gmail draft best-effort; Discard deletes it too.
3. **Base branch.** Merge `swarm/apps` first, then files, crew, providers, into `build`; framework work may start before the merge, Google parts wait for it.
4. **Scope.** Framework + `core.*` + `google.*` only. Other plugins register `widgets/<plugin>/` under the same contract in their own specs; viewers-uploads owns the one shared `Viewer`; widgets only link to it.
5. **Tool output.** Do not change the model-facing text. Tools build widget data from the raw API response they already fetch and request the extra fields (snippet, unread, attendee status, `self`, `organizer.self`, task status). `tasks_list` also fetches completed tasks for the card only.
6. **`ask_owner` answer.** Uses `ctx.loop.sendPrompt` with the widget entry's stored agent and session, `initiator: 'owner'`, surface `desktop`; busy agents queue; a missing session gives 409 and the card stays active.

Contradictions fixed:

- `authorizedBy`: not `'user'`; add `'owner'` to `AuthorizedBy` in protocol (daemon permission types and audit accept it).
- "Normal tool pipeline": made real by `runOwnerTool`.
- Policy `block`: checked by the route before running (HTTP 403); the in-turn path keeps its error string.
- `ToolCtx.widget`, manifest `widgets` and entry kind `widget` are new additions in this work; `outbox` kind comes from `swarm/apps`.
- `google_drafts` is created by this work (see Decision 2).
- Done flags: `tasks_list` fetches completed tasks for the widget; text stays open-only.
- Event attendee status, `myResponse`, `organizerIsMe`: taken from the raw response; `calendar_rsvp` is added; the "attendee writes" confirm rule is dropped (only `rsvp` has `confirm`).
- `openExternal`: new stricter `desktop:openWidgetUrl`; `openExternalSafe` untouched.
- Desktop tests: `node:test` + `renderToStaticMarkup` and pure-function tests; no snapshots, no new dependency.
- "No Mac/daemon side" stays true apart from the one-line type addition; `import.meta.glob` is supported by electron-vite; `EntryView` gets one dispatch case; text surfaces adopt `entryText` when they land.
- `/api/apps` policy routes come from `swarm/apps` (Depends on).

## Left to the builder

- The exact `WidgetFrame` and kit markup and class names, as long as they use the tokens.
- Relative-date and time-range formatting helpers (reuse any that exist).
- Where `parse` helpers live (a small shared validator is fine; no schema library).
- Icons for the action buttons (reuse `components/icons.tsx`).
- How the done state animates, if at all. Keep it subtle.
- The order in which tools are changed to post widgets. Ship the framework with `core.confirm` and `google.email` first, then the rest.
