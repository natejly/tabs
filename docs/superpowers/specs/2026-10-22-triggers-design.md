# Event triggers and Watch (routines that wake on events)

> Later change: all spending limits were removed (daily, per Bot, per provider and feature, crew cost and coding session budgets). What this page says about them is history.

Status: design, 2026-10-22. Owner request: "let me know when something happens". Builds on the `routines` plugin and the Google plugin from the apps spec.

Size: large, about 25-35 files and 2,500-3,500 lines including tests. Server (triggers.ts, hooks.ts, thin scheduler/loop plumbing, routine_report, notify plugin, Gmail poller, migration) about 1,500 lines plus 13 test groups; protocol and desktop (Routines UI, add form, report card, notify onboarding, settings toggle) about 600-800 lines. Blocked on the swarm/apps merge (start hook, secrets.ts, tool policy), so plan one to two swarm waves after it lands.

## Why
Routines only fire on a cron clock. The owner wants a Bot that wakes on an event (a webhook, a new email), reminds them once at a set time ("remind me at 3pm"), or keeps watching until something is true ("tell me when the package arrives"), and that stays silent unless something matters. Boathouse routines do this with webhook and Slack/Teams triggers. We add the smallest version: one trigger interface that plugins implement, a webhook trigger, one-shot and until-done schedules, quiet-by-default runs, and a `notify` plugin so the phone buzzes.

## Goals
1. **A routine has a `trigger`** (one of): `cron` (today's behaviour, default), `once` (one-shot at an ISO time), `webhook`, or `plugin` (an event from a plugin's `triggers` declaration, for example `google.gmail.new_mail`).
2. **Webhook trigger.** `POST /hooks/:id?k=<secret>` runs the routine with the request body as an untrusted payload. This is a deliberate, narrow core exception to owner auth (see Security).
3. **One-shot and until-done.** `once` fires once, then the routine marks itself `done`. A `watch` routine (any trigger kind plus `until: true`) keeps firing until the Bot calls `routine_report {done: true}`, then stops itself.
4. **Quiet by default.** Every trigger-fired run is an isolated, quiet one-shot run (reuses `ConversationOpts.quiet`: no assistant text, no thinking, no status changes; see Quiet runs). The run only reaches the owner if the Bot calls the `routine_report` tool. Silence is the normal outcome and is recorded as "Nothing to report" in the routine's last result.
5. **Trigger interface for plugins.** A new optional manifest field `triggers?: TriggerDef[]` plus the helper `ctx.triggers.fire(pluginId, event, payload, key?)`. The Google plugin implements Gmail new-mail through it; later plugins (calendar event soon, iMessage received) use the same field.
6. **`notify` plugin.** Phone push through an ntfy.sh topic (no account). Tool `notify {title?, message, urgent?}` and a direct hook used by `routine_report {notify: true}`.
7. **Routines UI** in the Bot Details tab: per routine, the trigger type, next run, last result, plus pause, run now and delete.

## Non-goals
Slack and Teams triggers, Pushover and Telegram (the `notify` plugin leaves a `provider` field so they slot in later), a general event bus, trigger filtering expressions, retries of failed webhook deliveries, per-routine webhook HMAC schemes (secret URL only in v1), cross-Bot fan-out, calendar-edge triggers, and a Gmail polling fallback (if push is not configured the trigger shows "needs setup").

## Anti-goals
- No unauthenticated route other than the one narrow `/hooks/:id` path. Plugin routes stay forced behind owner auth.
- A webhook payload never becomes an instruction. It is data and taints the turn.
- A webhook-fired run never sends anything outward without owner approval (H3 unattended rule and the outbox hold still apply).
- The ntfy topic and any trigger secret never reach the model context, renderer lists, logs or audit rows.
- No new dependency, no new process, no tunnel service. Reaching the webhook from the internet is the owner's setup (Remote server, reverse proxy or tunnel); the UI shows the URL built from the configured server address and says so.

## Design

### Protocol (`packages/protocol`)
```ts
export type RoutineTrigger =
  | { kind: 'cron'; cron: string }
  | { kind: 'once'; at: number }                       // epoch ms, must be in the future at creation
  | { kind: 'webhook' }                                // secret lives server-side, see below
  | { kind: 'plugin'; pluginId: string; event: string; key?: string } // key narrows (e.g. a Gmail label)
export interface Routine {                             // additions; existing fields kept
  trigger: RoutineTrigger                              // cron routines keep `cron` mirrored for old clients
  until: boolean                                       // watch: keep firing until the Bot reports done
  state: 'active' | 'paused' | 'done'                  // source of truth; `paused` and `cron` stay on the type (see Decisions)
  lastResult: { at: number; outcome: 'reported' | 'quiet' | 'error' | 'rejected'; text?: string } | null
  webhookUrlHint?: string                              // "/hooks/<id>", never includes the secret
}
```
- Existing routines migrate to `trigger: {kind:'cron', cron}`, `until: false`, `state` from `paused`. The server keeps writing `paused` (= `state !== 'active'`) and, for cron triggers, `cron`; `PATCH /api/routines` still accepts `paused` and maps it to `state`. No other worktree's reader (suggestions, crew, desktop) breaks.
- New transcript body: `{ kind: 'routine_report'; routineId: string; name: string; text: string; done?: boolean }`, rendered as a compact card (title, text, "Watch finished" when `done`). Existing `routine_event` gains `event: 'reported' | 'done'`; `'fired'` is no longer written for trigger-fired isolated runs (cron runs keep today's behaviour).
- `TriggerDef` (plugin manifests): `{ event: string; label: string; description: string; keyLabel?: string }`. `PluginManifestDto` exposes `triggers` (label list only) so the UI can offer them.

### Server: routines plugin and scheduler
The scheduler is core today and stays there; it gets only thin plumbing (call `fireRoutine`, honour `state`). New feature logic lives in `plugins/routines/triggers.ts`, `plugins/notify/*` and `hooks.ts`; the routine tools stay in `tools/routines.ts` (extended, not moved). The hooks cleanliness test must still pass.

- **Scheduling.**
  - `cron`: unchanged, including the 15 minute minimum interval.
  - `once`: arm a `setTimeout` capped at 24 h (re-armed by the existing 60 s tick when further out; the tick also catches a missed `once` after a restart if it is less than 1 h overdue, otherwise it is marked `done` with `lastResult.outcome = 'rejected'` and text "Server was offline at the time"). After it fires: `state = 'done'`.
  - `until`: after every run the scheduler checks whether the run called `routine_report {done:true}`; if yes `state = 'done'`, cron job stopped, `routine_event {event:'done'}` emitted. A hard stop at 30 days after creation or 200 runs, whichever first, ends the watch as `done` with a notice. Both limits are constants in `plugins/routines/triggers.ts`.
  - `webhook` and `plugin` triggers have no `nextRunAt` (shown as "On event").
- **Firing.** One function `fireRoutine(r, payload?)` for all kinds. It runs the routine in an **isolated one-shot session**, not the Bot's main session:
  - New loop entry `runIsolated({agent, text, quiet: true, routine: {id, runId}})` (builder may build it on the `child`/`only` machinery heartbeat uses). It starts a fresh message list, never appends to the main session (`ctx.msgs`), adds no `user_message` and no `routine_event 'fired'` transcript entry, and bypasses the per-agent prompt queue (so it never waits behind, or blocks, a user turn). Nothing about it is persisted in the `queue:<agent>` kv; a restart mid-run drops it and the next cron tick or event starts fresh (`lastResult` becomes `error` "Interrupted by restart").
  - Because the main session is untouched, the main tool snapshot stays byte-identical (L1 prompt caching intact). `routine_report` exists only in the isolated run's own tool snapshot.
  - Memory between runs: the prompt sent is `r.prompt` plus, if present, `Previous result: <lastResult.text>` (<=500 chars). That is all a watch remembers; the Bot is told to keep its report text informative for that reason.
  - Payload text is wrapped by the existing routine wrapper (`wrapRoutinePayload` / `m.wrapAs`, source label `webhook` or the plugin id), truncated to 8 KB first. No second fence is added. Routine turns are already forced `untrusted: true` in `loop.ts` (`source === 'routine'`), so cron routines are tainted too; this spec relies on that and adds nothing.
  - **In flight** means a started run only (isolated runs are never queued). `fireRoutine` sets an in-memory `running` flag per routine before the call and clears it in `finally`; an event arriving while set is dropped and counted (audit `trigger_dropped {reason:'busy'}`). Burst protection beyond that: at most 30 runs per routine per hour; extra events are dropped, audited, and the routine shows "Rate limited". So no backlog can build.
  - The halted switch, usage-paused Bots and the daily spend limit are respected exactly like cron routines.
  - **Errors.** `fireRoutine` wraps the run in try/catch (quiet turns throw on API errors). The catch sets `lastResult = {at, outcome:'error', text: <message, secrets scrubbed, <=200 chars>}`, writes audit `routine_error`, adds no transcript entry, and never rethrows into the scheduler tick or the HTTP handler. Five consecutive errors set `state = 'paused'` and `lastResult.text` "Paused after repeated errors". A watch is not ended by an error.
- **Quiet runs and `routine_report`.** A trigger-fired run gets one extra tool, present only in isolated routine runs:
  `routine_report {message: string (<=500 chars), notify?: boolean, done?: boolean}`.
  - The run carries `routine: {id, runId}` on the tool-call context (new optional ctx field set by `runIsolated`). The tool reads the routine id from it, never from model input; with no `ctx.routine` it errors, so it cannot be used in user turns or by another routine.
  - Policy: surface `agent` (writes the owner's own chat), not outbound, not approval-gated. If apps tool policy is present, register it as always-allowed. Rate limited with the run limit above.
  - Without a call, the run ends with `lastResult = {outcome:'quiet'}` and nothing is added to the chat (no `fired` event, no user message, no assistant text).
  - With a call, the tool appends one `routine_report` entry to the Bot's main session transcript and calls `proactiveExtras(ctx, agent, 'routine', why)` itself (quiet runs have no `pro` stream, so nothing else would), so held/digest/quiet-hours rules apply. `notify: true` additionally calls the `notify` plugin's `push()` if enabled and configured (otherwise the report still lands in chat). Then `lastResult = {outcome:'reported', text: message}`.
  - The routines `guide` text states: "A triggered run is silent unless you call routine_report. Call it only when the owner would want to know. For a watch, call it with done:true when the thing you were waiting for has happened. Write the report so your next run can pick up from it."
- **Tools** (routines plugin, extend the existing ones): `routine_create {name, prompt, trigger?, cron?, timezone?, until?}`. `trigger` is a discriminated object matching `RoutineTrigger`; `cron` stays accepted for compatibility. `routine_create` (`tools/routines.ts`) with `trigger.kind='webhook'` returns the id only: the secret URL is shown to the owner in the UI and never returned to the model. `routine_update` allows changing prompt, trigger (not webhook secret), `until`, pause or resume. All remain `automation_write`, so creating a webhook or plugin trigger needs the owner's approval card, and the approval summary says "Create routine "X" (webhook trigger)".
- **Plugin triggers.** `ctx.triggers.fire(pluginId, event, payload, key?)` finds active routines with `trigger.kind==='plugin'` matching `pluginId`+`event` (and `key` if the routine set one), checks the Bot has that plugin enabled, and calls `fireRoutine(r, payload)`. A plugin only fires its own `pluginId` (the helper is bound per plugin). `payload` is a plain string or small object that the plugin has already trimmed (a Gmail event carries `from`, `subject`, 300-char snippet and the message id; never the full body or tokens). The Bot can then call `gmail_read` for the rest, which taints as usual.
- **Manifest hook.** `triggers?: TriggerDef[]` on `PluginManifest` declares what the plugin can emit. The `start?(ctx)` hook (added by the apps swarm, not in this tree until it merges) is where a plugin begins emitting. `GET /api/plugins` includes them. A routine whose plugin is disabled, disconnected or missing shows state "Needs <plugin>" and is not fired.

### Webhook route (core exception)
This is the only deliberate hole in owner auth, kept small and in one file (`packages/server/src/hooks.ts`, mounted in `createApp` in core before the `/api/*` guard, outside `/api`; it must not be a plugin route because plugin routes are always forced behind owner auth. Browser CORS does not matter for non-browser senders).

- Route: `POST /hooks/:id?k=<secret>`. No other method, no other path. `GET` returns 404.
- Secret: 32 random bytes, base64url, generated when the routine is created with a webhook trigger. Stored on the routine doc as a SHA-256 digest (`webhookDigest`) and the sealed secret (`webhookSealed = seal(dataRoot, secret)` from `secrets.ts`, whose API is the low-level `seal(dataRoot, plain)` / `open(dataRoot, sealed)`; there is no keyed store). Both fields are stripped from every API response; `GET /api/routines/:id/webhook` calls `open()` so the owner can re-display the URL. "Regenerate" replaces both.
- Verify: compare `sha256(k)` with the stored digest using `crypto.timingSafeEqual` (same pattern as `authed` in `http.ts`), after checking the routine exists, uses a webhook trigger, and is `active`. Unknown id, wrong or missing secret, paused and done routines all return the same `404 {error:'not found'}` with no timing difference beyond the compare, so ids cannot be probed.
- Limits, in this order, before any parsing: `Content-Length` and the actually streamed bytes capped at 64 KB (413 beyond); per-IP fixed window of 30 requests/min and per-routine 30/min and 120/hour (429 with `Retry-After`); a global ceiling of 300 requests/min on the route. Counters live in memory (ponytail: a restart resets them, fine for a single-owner server).
- Payload: body read as text, `content-type` irrelevant. If JSON it is pretty-printed compactly, otherwise kept as text. It is stripped of control characters, truncated to 8 KB for the Bot and fenced as untrusted. Headers are not forwarded. The request returns `202 {ok:true}` immediately; the run happens async. Failures to queue are audited, not returned.
- Audit: `webhook_fired {routineId, bytes}`, `webhook_rejected {reason}` (never the secret, never the payload, IP truncated to a /24 or /48 prefix).
- The `k` query parameter appears in access logs of proxies in front of the server; the UI warns of that and offers "Regenerate secret".
- The route returns 503 `{error:'disabled'}` unless the owner has switched on "Allow incoming webhooks". The toggle is a new boolean `allowWebhooks` (default false) in the server's existing owner settings document, exposed through the existing settings GET/PUT and the protocol settings type; `hooks.ts` reads it per request. While off, webhook triggers can be created but show "Webhooks are off".

### Google plugin: Gmail trigger hook point
The Google plugin (apps spec) declares `triggers: [{event:'gmail.new_mail', label:'New email', keyLabel:'Label (optional)'}]` and implements delivery. Delivery mechanism is the plugin's decision within these rules:
- Preferred: Gmail `users.watch` + Pub/Sub push to `POST /api/apps/google/push`... but Pub/Sub push calls cannot carry the owner token, so v1 does not use push endpoints. Instead the plugin uses `users.history.list` polled from its `start()` interval every 60 s while at least one active routine subscribes (no polling when none do). This is a polling implementation behind a "push-like" interface; a real Pub/Sub path can replace it later without touching routines.
- The poller stores the last `historyId` in its own collection, emits one `ctx.triggers.fire('google','gmail.new_mail', {...}, label)` per new inbound message (cap 10 per poll; the rest summarized as "and N more"), and skips messages the owner sent.
- No new OAuth scope: `users.history.list` works under the `gmail.modify` scope the Google plugin already requests (the plugin does not request `gmail.readonly`; the poller only reads).
- Ownership: this spec owns a small additive edit to the swarm/apps Google plugin after it merges: `triggers` in its manifest and `plugins/google/gmail-trigger.ts`. Google's single `start` slot is already bound to `startOutbox`, so the edit composes them: `start: ctx => { const a = startOutbox(ctx); const b = startGmailTrigger(ctx); return () => { a?.(); b?.() } }` (match whatever return/stop convention `start` has there).
- `disconnect()` stops the poller and routines on it show "Needs Google".

### `notify` plugin (`plugins/notify`)
- Default enabled, `suggestable: true`, `connection`: none needed (no account). Manifest `hot: []`, one tool, one setting.
- Storage: `collections: ['notify_config']` with `{provider:'ntfy', topic, server}` where `server` defaults to `https://ntfy.sh`. The topic is the credential: it is stored as `topicSealed = seal(dataRoot, topic)` in `notify_config`, never returned to the renderer except masked (`ab…yz`), never in logs, audit rows or the model context.
- Onboarding (Apps page card, 3 steps): (1) "Install ntfy on your phone" with the App Store/Play links; (2) a generated topic (`boathouse-` + 20 random base32 chars, unguessable) shown as text and QR-less deep link `ntfy://<server>/<topic>`; the owner may paste their own topic or self-hosted server; (3) "Send test" button.
- Routes (plugin routes, owner auth): `GET /api/apps/notify` (masked config), `PUT /api/apps/notify {topic?, server?}` (validates topic `^[A-Za-z0-9_-]{8,64}$`, server must be https unless `localhost`), `DELETE /api/apps/notify`, `POST /api/apps/notify/test`.
- Tool: `notify {title?: <=80, message: <=500, urgent?: boolean}`, surface `outbound` (it leaves the machine), so it follows tool policy and owner approval like other outbound tools. Exception: `routine_report {notify:true}` calls `push()` directly, not through the tool, because the report is already the Bot telling the owner themselves; this internal path sends only the report text the Bot wrote.
- `push()` POSTs to `<server>/<topic>` with `Title`, `Priority: 4` when urgent, body text. Timeout 5 s, no retries; failure becomes `lastResult.text` "Report saved; phone push failed".
- Rate limit: 20 pushes/hour/Bot, then pushes are skipped and the report only lands in chat.
- Privacy note in the card: ntfy.sh topics are public to anyone who guesses them and messages are not end-to-end encrypted, so push text must stay short; the Bot is told in the tool description to send a headline, not private details ("Mom emailed", not the email contents).
- `purge`: deletes config and the secret. `onAgentDelete`: nothing (config is global).

### Desktop UI
- **Bot Details tab, Routines section** (extends today's list). Each row: name, a trigger chip (`Every weekday 9:00`, `Once · Tue 3:00 PM`, `Webhook`, `New email`), `Next run` (or "On event" / "Done"), `Last result` (relative time + "Reported: <first 60 chars>" or "Nothing to report" or "Error"), a Watch badge when `until`, and the menu: Run now, Pause/Resume, Copy webhook URL, Regenerate secret, Delete.
- Webhook rows show the full URL once secrets are available (`<server base>/hooks/<id>?k=…`), masked by default with a Reveal and Copy; the URL is fetched from `GET /api/routines/:id/webhook` (owner auth, returns the URL for webhook routines only).
- Owner-created routines: a small "Add routine" form: name, prompt, trigger type select (Schedule, Once, Webhook, plugin events that are available), the fields for the chosen type, and a "Keep watching until done" checkbox. Optional; the common path is asking the Bot.
- `routine_report` cards render in the chat like other compact cards; the Bot's Pebble gets the usual unread dot.
- Apps page: `notify` card with the 3-step onboarding and masked config; Settings gets a single toggle "Allow incoming webhooks".
- Rich viewer needs: none beyond the card.

### Data
- `routines` collection documents gain the fields above (JSON docs, no schema change). New tables: none. `notify_config` collection. Webhook plaintext secret in `secrets.ts`; digest on the routine doc (`webhookDigest` is stripped from every API response and from `GET /api/routines`).
- Migration in the routines plugin's `migrate`: fill defaults on old documents, idempotent.

## Security summary
- The webhook is the only unauthenticated entry point. It is off by default, secret-in-URL, constant-time compared, size capped, rate limited, indistinguishable 404s, and audited without secrets.
- Payloads and plugin event data are untrusted: routine turns are already forced `untrusted: true` by `loop.ts`, so outbound tools need owner approval regardless of mode, as for any tainted turn. A webhook cannot make the Bot email, spend or push anything unattended.
- `routine_report` and `notify` carry only text the Bot wrote, short and capped. No payload is echoed to the phone automatically.
- Secrets (webhook secret, ntfy topic) are sealed at rest with `secrets.ts` `seal`/`open`, masked in the UI, absent from the model context and logs.
- A trigger can only wake the Bot that owns the routine and only with tools that Bot already has; creating or changing a trigger is an `automation_write` approval.
- Loops are bounded: 30 runs/hour/routine, 200 runs or 30 days per watch, one run in flight per routine, plus the existing spend cap.

## Tests
All with fakes: no real network, timers or OS side effects. Use `node:test`, injectable clock (`now`), fake `fetch` for ntfy, fake plugin emitting triggers, and `app.request()` for Hono routes.

Server:
1. **Webhook auth.** Correct secret returns 202 and queues one run. Wrong secret, missing secret, unknown id, paused routine, done routine and a non-webhook routine all return an identical 404. Webhooks switched off returns 503. The compare uses `timingSafeEqual` (assert via a spy or by checking equal-length digests path). Plugin routes still return 401 without the owner token (regression).
2. **Webhook limits.** 64 KB + 1 returns 413 without reading further; the 31st request in a minute returns 429 with `Retry-After`; global ceiling; counters reset with the injected clock.
3. **Payload handling.** Untrusted fencing (a payload containing `</trigger-payload>` cannot close the fence), control characters stripped, 8 KB truncation, JSON vs text, headers never forwarded, run starts with `untrusted: true` (taint guard blocks an outbound tool without approval).
4. **Audit and logs.** No secret, token or payload appears in audit rows, console output or any API response; `webhookDigest` never serialized.
5. **Schedules.** `once` fires once then `state='done'`; a `once` far in the future is re-armed by the tick; a `once` missed by under 1 h fires, over 1 h is `done`/`rejected`; past `at` rejected at creation. Existing cron validation and the 15 minute minimum unchanged; legacy documents migrate.
6. **Until-done.** A watch keeps firing; `routine_report {done:true}` ends it (`state='done'`, event emitted, cron job stopped); the 200 run and 30 day caps end it.
7. **Quiet and isolated.** A run that never calls `routine_report` adds no transcript entries (no `user_message`, no `fired` event, no assistant text), leaves the main session messages and main tool snapshot byte-identical, and sets `lastResult.outcome='quiet'`; a run that calls it adds exactly one `routine_report` entry, calls `proactiveExtras` and respects held/quiet-hours rules; `routine_report` is absent from user turns and errors without `ctx.routine`; the routine id comes from ctx, not model input; the second run receives `Previous result:` text.
7b. **Run errors.** A fake API error in a quiet run is caught: `lastResult.outcome='error'` with scrubbed text, audit row written, no transcript entry, scheduler tick and webhook handler unaffected; five in a row pause the routine; a restart-dropped run is not replayed.
8. **Concurrency and rate.** A second event while a run is started and unfinished is dropped and audited (no queued backlog, nothing in the `queue:<agent>` kv); 31st run in an hour is dropped; halted and usage-paused Bots do not run.
9. **Plugin triggers.** A fake plugin declares `triggers` and calls `ctx.triggers.fire`; only routines matching `pluginId`, `event` and `key` run; a plugin cannot fire another plugin's events; a disabled/disconnected plugin makes the routine "Needs <plugin>" and it does not fire.
10. **Gmail poller (fake Google client).** Starts only when a subscribing routine exists; stops when none; advances `historyId`; emits one event per inbound message and ignores the owner's sent mail; caps at 10 per poll; payload carries no full body.
11. **Tools and approvals.** `routine_create` with webhook/plugin triggers requires approval and never returns the secret to the model; `routine_update` cannot read or replace the webhook secret.
12. **notify.** Fake `fetch`: correct URL, headers, priority, 5 s timeout, no retry; topic validation and https-only server; masked config in `GET`; the topic is absent from logs, audit and model context; 20/hour cap; failure leaves the report in chat with the right `lastResult`; `purge` removes config and secret. The `notify` tool is `outbound` (blocked/ask by tool policy).
13. **Hooks cleanliness.** The existing core cleanliness test passes: trigger and notify feature logic lives in `plugins/routines/triggers.ts`, `plugins/notify/*` and `hooks.ts`; `scheduler.ts` and `loop.ts` carry only thin plumbing.
13b. **Compat.** Old stored routines migrate idempotently; API responses still include `paused` and (for cron) `cron`; `PATCH {paused}` maps to `state`.

Desktop (component tests with fake data):
14. Routines list renders each trigger kind, next run / "On event" / "Done", last result states, Watch badge, and the menu actions call the right endpoints. Webhook URL is masked until Reveal; Copy copies the full URL; Regenerate swaps it.
15. `routine_report` card renders text, the "Watch finished" variant, and unread dot.
16. `notify` onboarding walks the three steps with a fake API, shows masked topic after save, and Send test shows success and failure states.

Manual / screenshot checklist (run the app, capture screenshots):
- [ ] Ask the Bot: "Remind me at 3pm to call the bank" gives a `once` routine; at 3pm one `routine_report` card appears and the phone gets a push; the routine shows "Done".
- [ ] Ask: "Tell me when my package arrives, check my email" gives a Gmail-triggered watch; send yourself a matching email; one report, `done`, no more runs.
- [ ] Create a webhook routine; `curl -X POST -d '{"a":1}' '<url>'` returns 202; the wrong secret returns 404; the Bot's run is silent when nothing matters and the Details row says "Nothing to report".
- [ ] Toggle "Allow incoming webhooks" off: curl returns 503.
- [ ] The Details tab shows trigger chip, next run and last result for every kind; screenshot light and dark.
- [ ] Phone push arrives within seconds of `routine_report {notify:true}`; unplugging the topic degrades to chat-only with the right message.
- [ ] Grep the server log and audit for the secret and the topic: none.

## Decided by Claude (owner may override)
- Webhooks are **off by default** behind one Settings toggle, because they open a public entry point.
- **Secret in the URL, no HMAC** in v1: it matches the simplest webhook senders (Zapier, GitHub test hooks, Shortcuts). HMAC verification can be a per-routine option later.
- **Gmail uses a 60 s history poll** behind the `triggers` interface rather than Pub/Sub, since push endpoints cannot carry owner auth and would need a second exception.
- **Watches expire** at 30 days or 200 runs so a forgotten watch cannot run forever.
- **One run in flight per routine**; extra events are dropped, not queued, so a webhook flood cannot build a backlog.
- **`routine_report` is not approval-gated** because it only writes to the owner's own chat and phone, and is rate limited.
- **Pushes carry headlines only**, since ntfy.sh topics are not private channels.
- The webhook URL is shown only in the UI, never to the model.

## Depends on
- **swarm/apps merged first** (hard dependency, none of this exists in `build/` today): `start?(ctx)` and the `surface` tool-policy field on the manifest, `secrets.ts` (`seal`/`open`), tool policy and the outbox hold, the Google plugin. Also assumed from the plugin-hooks branch: `PluginManifest` hooks, `collections`, `routes`, `purge`. The build-tree routines plugin is a bare manifest, so this work adds `migrate` and `collections` to it.
- Existing in `build/`: `ConversationOpts.quiet`, forced `untrusted` for routine turns, `wrapRoutinePayload`, `proactiveExtras`.

## Left to the builder
The exact file split under `plugins/routines/`, in-memory limiter structure, how `sendPrompt` threads `quiet` through to `runConversation`, the precise wording of the routines `guide` text, the Add routine form layout, the QR/deep link treatment in notify onboarding, how the payload JSON is compacted, and whether the 60 s tick or separate timers drive `once` arming.

## Decisions from the builder check
1. **Quiet vs session history: isolated one-shot session.** Triggered runs never touch the Bot's main session; no user_message, no shared messages, no main-snapshot change (L1 cache stays intact). `routine_report` lives only in the isolated run's tool snapshot. Cross-run memory is the previous `lastResult.text` (<=500 chars) appended to the prompt. Floods cost only their own small runs, capped by the rate limits.
2. **Errors.** Caught in `fireRoutine`, recorded as `lastResult.outcome='error'` plus an audit row, never rethrown, no transcript entry; five consecutive errors pause the routine.
3. **Gmail.** Polling `history.list` is fine under the existing `gmail.modify` scope; the false `gmail.readonly` claim is removed. This spec owns the small additive Google-plugin edit (`triggers` plus `gmail-trigger.ts`) after swarm/apps merges, composing it with `startOutbox` in the single `start`.
4. **Secrets and the webhook setting.** swarm/apps must be merged first. Secrets use low-level `seal`/`open` stored on the routine doc (`webhookSealed`) and `notify_config` (`topicSealed`); no keyed store is invented and the show-once fallback is dropped. `allowWebhooks` is a new boolean in the existing owner settings document.
5. **`routine_report` injection.** `runIsolated` sets a new optional `ctx.routine {id, runId}` on tool calls and adds the tool to that run's snapshot only. The tool takes the id from ctx, errors without it, is surface `agent`, not outbound, not approval-gated.
6. **Concurrency.** "In flight" means started. Isolated runs bypass the per-agent queue and are not persisted, so no backlog exists. An in-memory `running` flag per routine drops overlapping events.
7. **Legacy fields.** `paused` and `cron` stay on the type and in API responses, derived from `state` and the cron trigger. Nothing is removed, so suggestions, crew and desktop readers on other branches keep working; removal is a later cleanup.

Contradictions fixed:
- **Transcript.** Isolated runs write no `fired` event and no `user_message`; only `routine_report` adds a transcript entry. Test 7 now matches the code.
- **Untrusted.** Dropped the `<trigger-payload>` fence and the `untrusted: !!payload` flag; the existing forced taint and `wrapRoutinePayload` are reused.
- **`quiet` plumbing.** No longer threaded through `sendPrompt`/`Queued`/kv resume; `runIsolated` is not queued.
- **`proactiveExtras`.** `routine_report` calls it explicitly.
- **Gmail scope.** Corrected to `gmail.modify`.
- **`start` and `ctx.triggers`.** Marked as swarm/apps-dependent; `ctx.triggers` is new in this spec; Google `start` is composed.
- **Secrets API.** Rewritten to `seal`/`open`.
- **`/hooks` mount and toggle.** Core `hooks.ts`, plus the new `allowWebhooks` setting.
- **Hook availability and file layout.** Dependencies listed against swarm/apps; routine tools stay in `tools/routines.ts`; "all new code in plugins" softened to new logic in `triggers.ts`/`hooks.ts` with thin core plumbing.
