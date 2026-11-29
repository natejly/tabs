# Proactivity sweep: plan

A background sweep that reads connected sources, finds the few things that need the owner (a hard cutoff, someone waiting, a clash, a missing confirmation), and leaves one short nudge per thing in the Inbox. It never acts. It stays silent when nothing is new.

This extends the existing hidden `proactive` plugin (`packages/server/src/plugins/proactive/`), which already owns job watches, promise follow-ups, the repeat-ask routine offer and the morning digest. See `docs/proactivity-report.md` for what is there. No core files change except one generic protocol field (below).

## Pipeline

```
timer (60s tick in proactive.start)
  └─ due?  every N hours, or one idle check-in after the owner has been quiet
      └─ collectors (sources.*, replaceable in tests)
           gmail      unanswered inbound threads, last 14 days, metadata + snippet
           calendar   timed events, next 7 days
           gtasks     open Google Tasks with a due date
           app        Bot tasks/routines the owner is waiting on? no: already in Inbox. Skipped.
      └─ classify (rules first, LLM second)
           rules.ts   pure: deadline phrases + date parse, asks/waiting-party phrases, overlaps, reservation-without-confirmation
           LLM gate   decisions.predicate() on rule hits only ("is someone waiting on the owner or is there a real cutoff?"); null (no model) keeps the rule verdict
      └─ filter      state.ts: dedupe, change/closeness check, mute list, require deadline or waiting party, top 5 by priority
      └─ compose     one Inbox row per item: title, why it matters, deadline, next step, actions
      └─ Inbox       ctx.inbox.publish({ id: 'nudge:<key>', pluginId: 'proactive', kind: 'info', actionable: true, actions })
  feedback: inbox.act → state transition → retract
```

## Pieces

| File | What |
| --- | --- |
| `proactive/rules.ts` | Pure classifier. Input: `Signal` (source, key, title, text, from, at, link, start/end). Output: `Candidate` (key, kind `deadline` / `waiting` / `conflict` / `confirm`, deadline?, waitingOn?, why, next, link?, threadId?). |
| `proactive/state.ts` | Pure store logic over the `nudges` collection: `fingerprint`, `shouldSurface(prev, cand, now)`, `transition(rec, action)`, `prioritize`. |
| `proactive/sweep.ts` | `sources` (collectors), `runSweep(ctx, now)`, `sweepDue(ctx, now)`, config get/set. |
| `proactive/index.ts` | Wires timer, routes, `inbox.act`, `inbox.reconcile`, `turnDone` (records owner activity, one-time cleanup of the retired repeat-ask offer). |
| `rules.test.ts`, `state.test.ts`, `sweep.test.ts` | Unit tests (node:test via tsx). |

## Detection rules (rules.ts)

- **Deadline**: phrases like "free cancellation until", "cancel by", "due (on|by)", "expires", "last day to", "deadline", "check-in closes", "respond by", "RSVP by", with a parseable date/time near the phrase. Surfaced only when the deadline is in the future and within 14 days.
- **Waiting party**: an inbound, unanswered thread (last message not from the owner) with an ask ("could you", "can you send", "please send/confirm", "let me know", "waiting (on|for) your", "following up", "references", "?" addressed to the owner). Newsletters/no-reply/bulk senders are dropped (`List-Unsubscribe`, `noreply`, `notifications@`).
- **Conflict**: two accepted timed calendar events that overlap; or an event whose start is after a cutoff named in a related email (check-in closes 22:00, flight lands 23:10). The second is LLM-only territory; rules cover overlaps.
- **Missing confirmation**: a calendar event in the next 7 days that looks like a booking (flight, hotel, reservation, appointment, tickets) with no email in the window mentioning "confirm" plus a word from the title.
- **Google Tasks**: an open task due within 3 days.
- Anything with neither a deadline nor a waiting party is dropped. Conflicts count as a deadline (the earlier event start).

## Noise control (state.ts)

Record per key: `{ id, kind, source, title, why, next, deadline?, waitingOn?, link?, fp, status: open|handled|dismissed|muted, firstSeenAt, surfacedAt, updatedAt }`.

`shouldSurface(prev, cand, now)`:
1. `muted` (do-not-resurface): never.
2. no prev: yes.
3. `handled`: only if the fingerprint changed (a new message in the thread, a moved deadline).
4. `dismissed`: if the fingerprint changed, or the deadline is now within 24h and was not when dismissed.
5. `open`: already in the Inbox. Re-publish silently (no bump) unless changed or newly close, then bump it to the top as unread.
6. Otherwise no.

Per sweep: at most 5 new or bumped rows, ordered by deadline proximity, then waiting party, then age. No rows means no output at all: no "nothing new" note, no push.

Items whose deadline passed more than a day ago are closed (`handled`, retracted) by the sweep.

## A check-in is a Bot message

Findings are not cards and have no buttons. One sweep posts one plain `assistant_text` in the main Bot's chat (`plain: true`, badge "Routine"), built by the server from a fixed template: a single finding is a question ("I couldn't find a confirmation email for "<event>", which is on your calendar for <when>. Want me to look for the booking, remind you closer to the time, or leave it?"), several are a short numbered list with one closing question. Subjects, sender names and event titles are cleaned (`clean`, secrets redacted), capped and quoted; no model summarises the mail.

The owner answers in words and the Bot acts with its normal tools (`routine_create` for a reminder, the mail tools for a draft). Bookkeeping is `checkin_settle {ref, action: done | dismiss | mute}`, offered only while a check-in is open. While one is open the plugin's `context` hook adds a `<checkins>` block of refs and fixed labels (never other people's text). The model does not read the transcript, so the message itself reaches the Bot as a `<notice>` on its next turn.

Because the message holds other people's words, posting it latches the chat as having read outside content (`Loop.taintChat`), exactly like a mail read: later routines and sends in that chat ask the owner.

`inbox.reconcile` returns nothing, so any card from before is closed on boot. `cardsToMessage` (migrate, once, flagged in kv) posts the still-open old ones as one message when check-ins are on, and keeps them silent in the store when off.

## Schedule

- Config (collection `proactive_config`): `{ enabled: false, everyHours: 3, idleCheckin: false }` by default: nothing reads mail, calendar or tasks until the owner turns it on. A saved choice is kept. `everyHours` ∈ {1, 2, 3, 4, 6, 12}.
- Due when `enabled`, not halted, inside the main Bot's active hours (when set), and `now − lastSweepAt ≥ everyHours`.
- Idle check-in: when the owner has sent nothing for 6h and no sweep ran since their last message, run one sweep (once per quiet stretch).
- A sweep in flight blocks the next (busy flag). Collector failures are logged per source and skipped.

## Settings + UI

- Server routes: `GET/PUT /api/proactive/config`, `POST /api/proactive/sweep` (run now), `GET /api/proactive/nudges` (state log).
- Desktop (Bot editor, Routines): "Check-ins" switch (default off, copy says what it does) and "Check every" select. Dev mode: "Run a check now".
- Desktop and iOS render the message like any Bot message; there is no check-in-specific UI and iOS has no check-in setting.

## Tests

- `rules.test.ts`: each detection rule, negatives (newsletter, no date, past date, answered thread, declined event).
- `state.test.ts`: every `shouldSurface` branch, `transition` for done/dismiss/mute, priority order, cap of 5.
- `sweep.test.ts`: a fake `sources` run posts one message; a second identical run posts nothing; a changed thread is mentioned again; off by default; `checkin_settle` moves state; upgrade of old cards. `checkin.taint.test.ts`: a hostile subject stays quoted and the next turn is tainted.
- Scoped desktop spec `packages/desktop/e2e/pr/proactivity.spec.ts` for the Settings rows and the Inbox `url` action.

## Out of scope

Sending, booking, cancelling or buying anything. Push notifications for check-ins (they notify like any unprompted Bot message). Non-Google mail. iOS UI.
