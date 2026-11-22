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
| `proactive/index.ts` | Wires timer, routes, `inbox.act`, `inbox.reconcile`, `turnDone` (records owner activity, pattern offers). |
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

## Nudge shape and one-tap actions

Title: the item ("Recruiter is waiting for your references"). Summary: `why · due <when> · next: <step>`. Actions (all routed through `inbox.act`):

| Action | Effect |
| --- | --- |
| Remind me | Creates a once routine on the owning Bot at deadline − 2h (or +3h when no deadline). The tap is the yes. |
| Draft reply | Email items only. Sends the main Bot a prompt to draft a reply as a Gmail draft and not send it. The owner reviews in chat. |
| Open | Generic: new optional `url` on `InboxAction` (https only, validated in `Inbox.publish`); the desktop Inbox opens it externally instead of calling `act`. |
| Done | `handled`, retract. |
| Dismiss | `dismissed`, retract. |
| Don't show again | `muted`, retract. |

`inbox.reconcile` returns every `open` nudge so they survive restarts.

## Pattern → automation offers

The existing `followUp` offers a routine after a repeat ask in one turn. The sweep adds a slower signal: owner messages (last 14 days, `turnDone` with `source: 'user'`, normalized text kept in kv for 14 days) that repeat on 3+ distinct days. One offer through `ctx.suggestions.create` (one sentence, nothing scheduled until yes), recorded as a `pattern:<hash>` nudge record so it is offered once.

## Schedule

- Config (collection `proactive_config`): `{ enabled: true, everyHours: 3, idleCheckin: true }`. `everyHours` ∈ {1, 2, 3, 4, 6, 12}.
- Due when `enabled`, not halted, inside the main Bot's active hours (when set), and `now − lastSweepAt ≥ everyHours`.
- Idle check-in: when the owner has sent nothing for 6h and no sweep ran since their last message, run one sweep (once per quiet stretch).
- A sweep in flight blocks the next (busy flag). Collector failures are logged per source and skipped.

## Settings + UI

- Server routes: `GET/PUT /api/proactive/config`, `POST /api/proactive/sweep` (run now), `GET /api/proactive/nudges` (state log).
- Desktop Settings, General: "Proactive check-ins" switch (default on) and "Check every" select. Dev mode: "Run a check now".
- Desktop Inbox: nudges are ordinary Inbox rows with actions; the only renderer change is honoring `action.url`.
- iOS: the Inbox already renders server-sent rows. No iOS changes on this branch (the iOS-parity session owns that area); a `url` action is ignored there until it learns the field.

## Tests

- `rules.test.ts`: each detection rule, negatives (newsletter, no date, past date, answered thread, declined event).
- `state.test.ts`: every `shouldSurface` branch, `transition` for done/dismiss/mute, priority order, cap of 5.
- `sweep.test.ts`: a fake `sources` run publishes rows; a second identical run publishes nothing; a changed thread re-surfaces; disabled config posts nothing; actions retract and update state.
- Scoped desktop spec `packages/desktop/e2e/pr/proactivity.spec.ts` for the Settings rows and the Inbox `url` action.

## Out of scope

Sending, booking, cancelling or buying anything. Push notifications for nudges (the Inbox badge is the signal; add a push when one item is under 2h). Non-Google mail. iOS UI.
