# Proactive briefings

Branch `proactive-briefings` off `build`. A built-in plugin `briefings` (`packages/server/src/plugins/briefings/`) — nothing in core files.

## What it does

1. **Morning digest.** Once a day at a set local time, one message in the chosen Bot's chat that lists:
   - today's calendar (all visible calendars of the Bot's allowed Google accounts; time, title, location),
   - inbox: unread Gmail count + up to 5 newest unread (sender, subject) — **untrusted**, sanitized one-liners, never sent to a model,
     plus the count of Agent-inbox items waiting on the owner,
   - running tasks (`ctx.tasks`, status `running`),
   - routines due today (`ctx.scheduler`, not paused, `nextRunAt` before local midnight).
   Empty sections are left out; a day with nothing at all posts nothing.
2. **Pre-meeting cards.** About N minutes (default 10) before a timed (not all-day, not declined) event starts, one message with the
   meeting (time, title, location / Meet link, up to 8 attendees) and up to 3 "related" items from retrieval (title + short excerpt).

Both are built **deterministically** (no model call): cheap, predictable, nothing to approve. Posted as `assistant_text` with
`proactive: { source: 'routine', why: 'Morning briefing' | 'Before <title>' }` so the existing "why you're seeing this" UI applies.

## Quiet by default

Everything is off until the owner turns it on. Config (one app-wide doc in collection `briefings_config`, id `main`):

```ts
{
  agentId: string | null            // null = main Bot
  morning: { enabled: false, time: '07:30', weekdaysOnly: false, notify: false,
             sections: { calendar: true, email: true, tasks: true, routines: true, inbox: true } }
  meetings: { enabled: false, leadMinutes: 10 /* 5|10|15|30 */, notify: false, related: true }
}
```

`notify: true` also pushes a headline only (`"Morning briefing: 4 events, 12 unread"`, `"In 10 min: <title>"`) through the notify
plugin's `push()`; a missing phone setup is ignored silently. Nothing posts while the app is halted.

## Retrieval behind an interface

```ts
interface Retriever { search(q: string, o: { owners: string[]; k?: number }): Promise<{ title: string; chunk: string; ref: string; kind: string }[]> }
```

The shape is a subset of hybrid-rag's `Retrieval.search` (`RagHit`), so swapping is one line once that slot lands
(`ctx.slots` `retrieval` provider when ready, else keyword). Today's implementation, `keywordRetriever`: BM25 (`rank` from
`toolsearch.ts`) over the Bot's context-index items (`collect` from `plugins/core/ctxindex.ts`: files, canvases, docs, chats, outputs),
**skipping `untrusted` items**. Query = event title + attendee names. Excerpt = ~200 chars around the first matching word.

## Scheduling

`start()` runs a 60 s unref'd interval (`now` injectable for tests):
- morning: due when local time (settings timezone) is in `[time, time+60min)` and today's date ≠ `kv briefings:morning:last`.
- meetings: upcoming events for the next 2 h are fetched at most every 10 min (cached); each tick, an event whose start is
  within `leadMinutes` and not yet in the sent set (`kv briefings:meet:<eventId>:<start>`) gets a card. Events already started are skipped.
Google errors are logged and skipped (never a chat error). No Google account = calendar/email sections just disappear.

## Surface

- Routes (owner auth): `GET/PUT /api/briefings/config` (zod-validated, selects for time/lead), `POST /api/briefings/preview`
  `{ kind: 'morning' | 'meeting' }` → returns the text without posting (for the settings view's "Preview" button).
- Desktop: `BriefingsView` registered in `components/apps/views.ts` under `briefings` (Apps → Briefings): toggles, a time select
  (15-min steps), lead-time select, Bot select, section checkboxes, notify toggles, Preview.
- No Bot-facing tools (`tools: []`, `suggestable: false`).

## Tests

`plugins/briefings/briefings.test.ts` (node:test, `makeCtx`): digest text from fake sources and omitted empty sections; morning fires
once per day inside the window only, honours `weekdaysOnly`, off by default; meeting card fires once inside the lead window, skips
all-day/declined/started; keyword retriever ranks and skips untrusted items; config validation.

## Not in scope

Model-written summaries, per-Bot briefings, Gmail push triggers, a dedicated card widget (plain markdown message for now).
