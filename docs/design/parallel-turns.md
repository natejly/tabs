# Parallel turns: run unrelated messages side by side

Status: proposal, not implemented. Owner ask: "when i spam stuff we can have parallelization of tasks?"

Today, an owner message sent while a Bot's turn is running is routed into that turn as a steer (`loop.ts` `sendPrompt` → `place` → `takeSteers` at the next tool-result boundary). That is right for follow-ups ("use eBay instead") and wrong for unrelated asks ("clean up my disk" while it shops). The unrelated ask waits behind work it has nothing to do with, and it bends the running task toward a goal that isn't its own.

## What exists already (build on it, don't duplicate it)

- **Side turns.** `SendPromptRequest.parallel` ("New request" button, ⌘⌥Enter) starts `Loop.startSide`: its own model session `<sid>~p<id>`, seeded with the main history up to the start of the running turn. It is told what else is in progress (`<parallel>` block), its replies go to the same chat, and when it ends the exchange is folded into the main history (`fold`, held in `run.merges` while a main turn runs). There is a cap of `MAX_LIVE = 3` owner turns per Bot (main + 2 side). Past it, the message is held behind the main turn as an ordinary queued message.
- **Background workers.** The `task` tool (`tools/task.ts`, `MAX_RUNNING_SUBAGENTS = 4`) runs a self-contained job in a fresh context that can't see the chat. Its result comes back as a message.
- **Steers** are flagged on the entry (`steering`, `queued`, `deliveredSeq`) and pinned at the foot of the chat until read (`queueOrder.ts`). The queued chip has Send now / Don't send / Edit / Remove (`EntryView.tsx` `QueuedActions`) backed by `POST /api/queued/:id` → `Loop.queued`.
- **`turnRoute` plugin hook**: runs on every owner send with `busy`. Today it can set a turn model, preface or note, but not the routing.

So the plumbing for a second concurrent owner turn is already there. What's missing: (1) deciding when to use it without the owner pressing a button, (2) making shared resources safe (above all the browser), and (3) showing parallel work clearly.

## 1. Related or unrelated?

Options:

| Option | Pros | Cons |
|---|---|---|
| A. Explicit control only (the existing "New request" button, plus "Run separately" on the queued chip) | No wrong guesses; no extra cost | The owner must know and remember; spamming messages means steering by default |
| B. Heuristics (reply-to/quote, pronouns and deixis like "it/that/instead/also/stop", very short messages, same URL or entity as the turn) | Free, instant | Brittle in both directions; "also clean my disk" has "also" and is unrelated |
| C. Cheap classifier: the background model (`ctx.settings.lowModel`, same pattern as steerack) gets the new message, the running turn's request text and the last tool line, and returns `{ related: 'steer' \| 'separate' \| 'unsure', confidence }` | Handles the eBay vs disk case well; ~1 low-model call per mid-turn send; can run in parallel with the steer bookkeeping | Latency (has to answer fast or be ignored); cost; can be wrong |

**Recommendation: C, gated by B, with A as the override. Default to steer when unsure.**

1. Hard rules first, no model call:
   - `replyTo` pointing into the current turn, a quote, or an explicit stop/cancel (`feel.ts` cancel heuristic) → **steer**.
   - The owner picked "New request" → **separate**.
   - The Bot is not busy → normal turn.
2. Otherwise route as a steer **immediately** (no added latency, today's behavior), and run the classifier with a ~1.5 s budget alongside it.
3. If the classifier says `separate` with high confidence **and the steer has not been read yet**, move it: take it out of `run.queue` (same path as `Loop.queued(..., 'edit')`, minus the withdraw), clear its `steering` flag, and start it as a side turn. The bubble's chip changes from "Steer" to "Running separately". If the model already read it, leave it alone: the turn already took it.
4. If it says `unsure`, or the call times out or fails, it stays a steer. The queued chip still offers **Run separately**.
5. The chip always offers the opposite action: "Run separately" on a steer, "Fold into current task" on a separate one (the latter only while the side turn hasn't produced output; after that it means Stop that request plus a steer).

Why steer as the safe default: a wrong "separate" duplicates work, and two turns may fight over the same page or file. A wrong "steer" just delays the ask, which is today's behavior. The classifier only ever moves a message from steer to separate, never the other way.

Setting: "Run unrelated messages in parallel" (Auto / Ask / Off) under the Bot's chat settings, default **Ask** in v1 (see phases).

## 2. Where a parallel request runs

**A second concurrent turn on the same thread (a side turn), not a background worker.**

- A side turn can talk to the owner, ask approval cards, use the Bot's full toolset and memory, and its exchange folds back into the main history so later turns know it happened.
- A `task` worker can't see the chat, answers only through its parent, and needs a self-contained brief. That is fine for jobs the Bot itself chooses to delegate, but the wrong shape for an owner's direct ask.
- The side turn's prompt already tells it to start `task {background: true}` for long work, which keeps the slot short.

What it shares, and how conflicts are avoided:

| Resource | Today | Needed |
|---|---|---|
| **Browser tabs** | One browser session per Bot with a single `current` tab (`boathouse-browser/session.ts` `tabOf` falls back to `s.current`). Two turns would navigate each other's tab | **Tab lease per turn**: each turn (keyed by its model session id `mSessionId`) owns the tabs it opened or was handed. `tabOf` resolves "current" per turn, not per Bot. A tool call on a tab leased to another live turn fails with "That tab is in use by another request; open a new tab." The live page card shows which request drives which tab (see §4). Owner control (`control.ts`) is already per tab |
| **Files / shell on the owner's computer** | No locking | v1: none beyond the prompt's `<parallel>` note. v2: an advisory per-path write lock in the host write tools (a write to a path another live turn wrote in the last N minutes gets a soft error asking it to confirm) |
| **Approvals** | Keyed by session; `approvals.steer` declines only the main turn's own cards | Side turns already use their own sid. Each card must name the request it belongs to ("For: clean up my disk"); the card already has an `agentId`/session, so it needs the request's message id for the label |
| **Memory writes** | Facts plugin, plans, checkpoints | Facts: last write wins, acceptable. **Plan/checkpoint** (`loadCheckpoint`, steerplan) is per Bot session: a side turn must not overwrite the main turn's plan. Scope the plan to `mSessionId`, or don't let side turns write a plan in v1 |
| **Taint latch** (`chatLatch`) | Per chat | Keep per chat: anything one turn read taints the chat for the next turn. A side turn already reads and writes the same latch |
| **Turn model override, effort** | `setTurnModel(agentId, sid)` | Per `mSessionId` |
| **Coding sessions, workers** | Per Bot; Stop ends workers only when no other thread runs | Unchanged |

## 3. Caps, queueing, cancellation

- **Per Bot:** keep `MAX_LIVE = 3` owner turns (main + 2). Tie it to a setting later.
- **Global:** a new cap across Bots (default 6 live owner turns), so a burst can't run every Bot at once and blow through rate limits. It reads the existing `runs` and `sides` maps.
- **Past the cap:** the message becomes a *separate queued* request, not a steer and not merged into the main turn (today it falls back to being held behind the main turn, so it gets merged into the next turn's "The owner sent N messages" batch). Its chip reads **"Waiting · 2nd in line"**, with Run now (bumps it into a slot by cutting nothing; it waits for the first free slot), Steer into current task, and Remove. It starts when any slot frees, in send order.
- **Cancellation:**
  - The chat Stop stops everything (today's `interrupt` already aborts sides).
  - Each request's lane gets its own Stop, which calls `interrupt(agentId, messageId)`. That already supports stopping the one turn answering a message (`sides.find(s.messageId)` / `run.turn.messageId`).
  - A stopped side turn folds what it said, marked stopped.

## 4. How parallel results show in the chat

- **Lanes, not interleaving.** While more than one request runs, each request's live output (thinking, tool rows, streaming text) renders in a compact lane card under the message that started it: "Clean up my disk · Working · 40s", with its own Stop. The main transcript keeps chronological order for finished replies. A lane collapses into its final reply when done.
- **Threading.** Every assistant entry of a side turn carries `replyTo = <starting message id>` (BlockStreams already takes `turn.replyTo`), so the reply shows the quote line. Finished replies are ordered by completion time, like a real conversation.
- **Indicators.** `agent.answering` is already an array of message ids. Make the typing indicator per lane: the main one stays at the foot; each lane shows its own status line with `statusClock` computed from its own message's `createdAt` (`answeringStartedAt` per id, not `[0]`). The Bot's rail status stays "working" while any lane runs.
- **Page cards.** Each card names its request ("Driving for: lowball the eBay seller"), using the tab lease. This also fixes the ambiguity behind the Amazon/eBay card confusion in the stale-steer report.
- **Steer acks** (steerack) are not posted for messages that become separate; the lane itself is the acknowledgement.

## 5. Data model and protocol

- `user_message` body: `lane?: 'steer' | 'separate'` (how the server routed it, after any reroute); `splitBy?: 'owner' | 'auto'`; `waitingPos?: number` while it waits for a slot. The existing `queued`/`steering`/`deliveredSeq` stay as they are.
- `assistant_text`, `tool_call`, `thinking` entries of a side turn: `replyTo` (exists on assistant_text; add to the others) or a `laneId` equal to the starting message id, so the client can group the lane.
- `Agent.answering: string[]` already exists. Add `lanes?: { messageId: string; status: 'thinking' | 'working' | 'waiting'; startedAt: number }[]` to the agent payload, or derive it from entries.
- `POST /api/queued/:id` actions: add `separate` (steer → side turn) and `steer` (waiting-for-slot → steer).
- Settings: `parallelRouting: 'auto' | 'ask' | 'off'` per Bot (with a global default); `maxLiveTurns` global.
- Plugin hook: extend `turnRoute`'s return with `route?: 'steer' | 'separate'` so the classifier lives in a plugin (`plugins/parallelroute/`), per the plugin-first rule. Core only learns a generic "a plugin may reroute a mid-turn message" hook plus `Loop.reroute(messageId, 'separate')`, which re-checks that the message is unread.
- Browser plugin: tab lease map `{ tabId → mSessionId }` in the browser session, released when the turn ends.

## 6. Effort (rough) and risks

| Piece | Effort |
|---|---|
| "Run separately" on the queued chip + `Loop.reroute` + global cap + waiting position | 2–3 days |
| Browser tab lease per turn | 2–3 days (the session/current-tab model is the riskiest change) |
| Lanes UI + per-lane indicators + Stop | 3–4 days |
| Classifier plugin + setting + chip copy | 2 days |
| Plan/checkpoint scoping, approval labels | 1–2 days |

Risks:
- **Wrong auto-split** duplicates or conflicts work → steer default, high-confidence threshold, an easy "Fold into current task", and Ask mode first.
- **Reroute race**: the model reads the steer between the classifier answer and the reroute. `reroute` must be synchronous against `run.queue`, like `queued('edit')`, and give up if the message is gone.
- **History coherence**: folded side exchanges land after the main turn. The main turn doesn't see the side turn while it runs (by design). Two turns may contradict each other; the `<parallel>` note limits that.
- **Cost**: N turns means N× tokens; the caps bound it.
- **Browser**: a Bot whose single visible window shows one tab at a time; leases must not break the owner's "Take over".

## 7. Phased plan

1. **v1 (smallest safe):**
   - "Run separately" on the queued Steer chip, reusing `startSide` via a new `Loop.reroute` (unread steers only).
   - Past-cap requests wait as separate requests with a visible position, instead of merging into the main turn.
   - Global cap.
   - Side-turn replies get `replyTo`.
   - No auto-classification; no browser change, but side turns are told not to use the browser while another turn holds it (a soft error if they do).
2. **v2:**
   - Browser tab lease per turn, page cards naming their request.
   - Lanes UI with per-lane indicators and Stop.
   - Plan scoping.
3. **v3:**
   - Classifier plugin in **Ask** mode: it suggests "Looks unrelated: run separately?" on the chip, nothing moves on its own.
   - Measure how often the owner accepts.
4. **v4:**
   - **Auto** mode (high-confidence reroute of unread steers), once v3 shows the suggestions are reliable.
   - Advisory file write locks.
