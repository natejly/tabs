# Chat: concurrent requests, reactions and replies, question cards

Date: 2026-10-22 · Branch: `chat-concurrency-reactions-questions` (base `origin/build`)

Three chat features. All three touch `packages/server/src/loop.ts`, `packages/protocol/src/index.ts` and the desktop entry view, so they ship together.

## What exists today

- `Loop` keeps one `Run` per Bot: a priority queue and one executing turn over the Bot's model session (`ctx.msgs`, one alternating user/assistant log per session id).
- An owner message sent while an owner turn runs is a **steer** (`Queued.steer`): `takeSteers` folds it into the running turn at its next boundary (after a model step or tool round). Alt+Enter (`queue: true`) waits instead. Messages less than `batchMs` apart before a turn starts merge into one (P2).
- `interrupt(agentId)` aborts the run and drops the queue. No per-turn stop.
- Transcript entries (`ctx.tx`) are JSON bodies; `tx.update` merges a patch, so new optional body fields need no migration.
- `ask_owner` (core plugin, `plugins/core/widgets.ts`) posts a `core.choice` (2-6 options) or `core.confirm` widget; a tap re-enters the Bot through `sendPrompt({ queue: true })` with `[Answered "title"] label`. Desktop renderers in `widgets/core/index.tsx`.

## 1. Double texting: triage and parallel turns

### Triage

When an owner message arrives and at least one **owner turn is live** (the main turn or a side turn), and it is not `queue: true`, the Loop asks `triage` what it is:

| verdict | meaning | action |
|---|---|---|
| `steer` | follow-up / correction to a live turn (`target` = that turn's messageId) | today's steering, into that turn |
| `parallel` | independent request | start a side turn |
| `both` | corrects a live turn **and** asks something new | steer the target with the whole message, and start a side turn told the steering part is already handled |

`Loop.triage(input) => Promise<Verdict>` is a property (tests replace it, like `batchMs`). Default:

1. Deterministic shortcuts, no model call: a message whose `replyTo` is a live turn's message (or one of its reply entries) → `steer` that turn. Only one live turn and the message opens with a correction cue (`no`, `wait`, `actually`, `instead`, `also`, `and`, `stop`, `nvm`, `not that`) → `steer`.
2. Otherwise one small non-streaming call on the provider's fast model (`FAST` in `voiceRoute.ts`), no tools, ~1 s budget: input is each live turn's request text (clipped 300 chars) and the new message; output is `{"verdict":"steer|parallel|both","target":"<id>"}`.
3. Any failure, timeout, unknown target or unparsable reply → `steer` the newest live turn (today's behavior). Triage never blocks the message from being recorded: the user_message entry is added first, then triage runs.

The verdict is audited (`triage`, with verdict + whether the model was asked).

### Bursts: coalescing, corrections, quick vs long

- **Window.** `Loop.batchMs` (1.5 s, tests shrink it) is reset by every owner message; a burst is read together for at most `BATCH_CAP_MS` (5 s) after its first message.
- **Idle Bot.** The first message waits out the window (P2); all burst messages then run as ONE turn whose input is the messages joined in arrival order.
- **Mid-turn.** Messages arriving while an owner turn runs wait out the same window (`Loop.bursts`), then the whole burst gets ONE triage call (its input text is the messages joined) and one verdict, one burst at a time per Bot.
- **Corrections** ("actually make it 3pm") get a `steer` verdict (cue shortcut or `replyTo`): every message of the burst folds into the running turn at its next boundary. No new turn starts.
- **Separate asks.** A burst is not split per message. If triage says `parallel`/`both`, the burst becomes ONE side turn whose `<parallel>` note tells the model to answer each separate ask under its own clear answer. Chosen over one side turn per ask to keep the cap (3 live turns) and the history merge simple.
- **Quick vs long.** Triage may add `"long": true` for a new ask that is research, multi-step or tool-heavy. Its side turn is then told to hand the work to a background worker (`task {background: true}`) and reply briefly, so quick asks in the same chat are answered right away. Quick asks arriving during a long main turn already run as side turns. Gap: a burst to an idle Bot is one turn, with no triage, so a long ask in it relies on the model's inline tool budget to delegate.

### Side turns

- A side turn runs on its own model session `"<sessionId>~p<n>"`, seeded with a copy of the main history **up to the start of the in-flight main turn** (`Run.turnStartLen`, the msgs length before the turn appended its user message). That prefix is always well-formed (ends with an assistant message), so the copy never carries a dangling `tool_use`. Then a note `<parallel>Other requests are being worked on right now: "<text>" … Don't do that work; answer only this message.</parallel>` and the new message.
- Its transcript entries (text, tool cards, approvals) go to the Bot's normal chat session (`tSessionId` = current session), so the owner sees them inline. Every `assistant_text` it posts carries `replyTo: <the messageId it answers>`.
- Cap: **3 live owner turns per Bot** (main + 2 side). A `parallel` verdict past the cap queues the message as a normal (non-steering) message behind the main turn.
- Steering a side turn uses the same boundary mechanism: each side turn has its own pending-steer list.
- Merge back: when a side turn ends, its exchange is folded into the **main** history as a pair `user: <its message head + text>` / `assistant: <its final text>` (tool details stay in the side session, which is then cleared). The pair is appended only while no main turn is executing: if one is, the pair waits on `Run.merges` and is appended when that turn ends (before the next queued message starts). So the main history stays alternating, and every message is in order of *completion* for the model, while the transcript keeps arrival order (entry `seq`) with `replyTo` links.
- Status: the Bot shows `thinking`/`working` while any turn is live and goes `idle` only when none is.
- Restart (P6): side turns are not resumed; a side turn in flight at a restart is lost (its user_message entry stays, its partial text keeps `streaming: false` via the existing repair). ponytail: add a resume path if this shows up in practice.

### Conflicting writes

Calls that change something (`def.write`, or a tool with a `surface`) take a per-Bot async lock keyed by `<owning plugin>:<resource>` where resource is the first of `path | file | id | documentId | canvasId | routineId | to` found in the input, else `*` (the whole plugin). Reads never lock. Two turns writing the same file run one after the other; different resources run concurrently. The lock is only contended when more than one turn is live, so single-turn chats pay nothing. ponytail: key heuristic by input field names; give tools an explicit `lockKey(input)` if a plugin needs finer keys.

### Stop

- `interrupt(agentId)` (existing Stop, kill switch) stops everything: main run, side turns, queue.
- `interrupt(agentId, messageId)` stops only the turn answering that message (main or side). Stopping the main turn this way aborts that turn only; queued messages still run. API: `POST /api/interrupt { agentId, messageId? }`.
- Desktop: while 2+ turns are live, each streaming reply bubble shows a small stop button (stops that turn); the composer Stop still stops all.

## 2. Reactions and replies

### Protocol

```ts
type Reaction = { emoji: ReactionEmoji; by: 'owner' | 'bot'; at: number }
type ReactionEmoji = '👍' | '❤️' | '😂' | '✅' | '👀' | '🎉' | '😮' | '🙏' | '👎'
// on user_message and assistant_text bodies:
reactions?: Reaction[]
/** entryId of the message this one answers or quotes. */
replyTo?: string
// SendPromptRequest:
replyTo?: string
```

One reaction per (emoji, by); toggling removes it. Stored in the entry body (`tx.update`), so persistence and SSE come for free.

### Owner side

- `POST /api/entries/:entryId/reactions { emoji, on }`: only on `user_message` / `assistant_text` entries; emoji must be in the set.
- An owner reaction on a Bot message is not a turn. It is queued as a notice (`suggestions.addNotice`) so the Bot sees `Owner reacted 👍 to your message "<first 80 chars>"` at the start of its next turn.
- Reply: the composer gets a "Replying to …" chip (set from a Reply action on any message). `sendPrompt` stores `replyTo` on the user_message and the model sees `<reply_to id="…">quoted text (≤300 chars)</reply_to>` in the message head. A reply to a live turn's message steers that turn (triage shortcut).

### Bot side

- Every user message head now carries `<msg id="<entryId>"/>` so the Bot can name messages.
- Tool `react { emoji, message_id? }` (core plugin, owner chats only): adds a `by: 'bot'` reaction to that user message, default the message this turn answers. A turn that only reacts posts no text: the "On it, checking now." filler is skipped for `react`, `ask_owner` and `pass`.
- Tool `reply_to { message_id }`: the rest of this turn's text replies to that earlier message (sets the turn's `replyTo`; default is the message the turn answers).
- Prompt guidance (tool descriptions): react instead of a text reply when the owner's message only acknowledges (thanks, ok, 👍); react alongside a reply sparingly; never react to every message.

### Desktop

- Reactions render as small pills under the bubble (owner's and Bot's, Bot's marked). Hover on a bubble shows a reaction bar (the emoji set) and Reply.
- A bubble with `replyTo` shows a one-line quote of the target above it; clicking scrolls to the target.
- iOS parity: noted in `2026-10-21-ios-app-design.md` (render pills + quote, long-press to react/reply, same endpoints).

## 3. Question card (`ask_owner`)

The request names an `ask_user` tool; the codebase already has `ask_owner` doing the single-choice/confirm part, so it is extended rather than duplicated.

- New inputs: `multi?: boolean` (options become checkboxes plus a Send button), `other?: boolean` (default true: a free-text "Other…" field with Send).
- `core.choice` actions: `answer { option?, options?, other? }` where `options` is newline-joined ids (multi) and `other` ≤ 500 chars; at least one of them. Answer text: `[Answered "title"] Label A, Label B` / `[Answered "title"] Other: <text>`. New `dismiss` action: closes the card (`note: 'Dismissed'`), sends no turn, and leaves a notice `Owner dismissed your question "title" without answering.` for the next turn.
- The answer message carries `replyTo` = the widget entry, and resumes the Bot as today (`queue: true`).
- Description guidance: "Use only when you genuinely can't tell what the owner wants and the answer changes what you do. Don't ask for confirmations you can decide yourself; just do it and say so. End your turn after asking."
- Desktop: checkboxes for `multi`, an Other input, a Dismiss (×) control.

## Tests

- `triage.test.ts` (or in `steer.test.ts`): shortcut verdicts (replyTo, correction cue), model verdict parse, failure → steer.
- Parallel turns: two independent messages produce two replies each with the right `replyTo`, both exchanges appear in main history in a valid alternating order, a side turn ending mid-main-turn merges only after it; cap → queued; per-turn stop leaves the other turn running; stop-all stops both; same-resource writes serialize.
- Reactions/replies: owner reaction endpoint persists + toggles, rejects other emoji/kinds; `react` tool persists a bot reaction; `replyTo` on sendPrompt persists and reaches the model head; notice on owner reaction.
- Question: multi answer, Other answer, dismiss (no turn, notice), answer resumes the Bot with `replyTo`.

## Out of scope

- Resuming side turns after a restart.
- Reactions on non-text entries (tool cards, widgets).
- iOS implementation (spec note only).
