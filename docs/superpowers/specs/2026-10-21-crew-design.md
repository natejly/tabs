# Crews, @mentions and Bot-to-Bot messages

> Later change: all spending limits were removed (daily, per Bot, per provider and feature, crew cost and coding session budgets). What this page says about them is history.

Status: owner-approved direction, 2026-10-21. It builds on the `sections` branch (rail folders, section files and instructions) and replaces both sections and rooms.

## Decisions (owner)

- **One concept, called a Crew.** A crew is a group of Bots shown like an iOS app folder. It is **not an agent**: no persona, emoji or model of its own.
- **No fixed turns.** Bots chip in when they have something to add, tag and call each other, and the conversation stops on its own at a natural point. It should feel like a swarm, not a round-robin.
- **`@` mentions work in every chat.**
- **Bots can message each other anywhere in Boathouse**, not only inside a crew.

## Model

- **Crew record.** `Crew {id, name, color?, memberIds[], instructions, threadSessionId, createdAt}` lives in the `crew` plugin collection.
  - A Bot can be in several crews. Rail placement is separate: a Bot shows inside at most one folder (its `homeCrewId`) and is otherwise ungrouped.
- **Shared context.** A crew's instructions and its shared files (section files, renamed to crew files) are visible to every member, in the crew thread and in that member's 1:1 chat. This is the existing section context block.
- **Migration**, idempotent and tested:
  - Each section becomes a crew with the same members, instructions and files.
  - Each room becomes a crew whose thread takes the room's transcript. The room's agent row is retired, and its old id is kept as an alias so links still resolve.
- **Core.** `roomTurn` and room handling leave core `loop.ts`. Core gains one generic hook, a conversation driver: a plugin can own how a non-Bot thread runs its turns. The crew plugin implements it.

## The floor: who speaks next

The thread runs as a loop of steps. After each message, by the owner or a Bot, the plugin picks the next speakers:

1. **Forced.** Bots @mentioned in that message speak next, in mention order. A mention from the owner always wins.
2. **Router.** Otherwise a cheap model (the activity summarizer pick: Haiku on Anthropic, nano on OpenAI) gets the member list with their one-line roles plus the last ~20 messages. It returns `0–2` Bots that clearly have something new to add, with a confidence score. Picks below a threshold are dropped. **Returning nobody is the normal way a conversation ends.**
3. **Pass.** A Bot that gets the floor may call `pass {}` (no visible message) when it has nothing to add. Its prompt says: "Reply only if you add something new; otherwise pass. Tag a crewmate with @Name when they should answer." Two passes in a row end the step.
4. **Parallel thinking, serial posting.** Up to 2 picked Bots run at once. Their messages post in finish order, and each new message re-runs the floor pick.
5. **Brakes**, enforced by the plugin and not by the model:
   - at most 8 Bot messages per owner message, and at most 3 per Bot;
   - a per-thread cost cap, default $0.50, settable in Tweaker › Crew;
   - a wall-clock limit of 5 minutes;
   - a new owner message or the **Stop** button halts everything in flight.
   When a brake trips, the thread shows a quiet "Crew paused. Say continue to keep going."
6. **Visible state.** The thread shows "Planner is thinking…", using the activity line, for each Bot holding the floor.

## @mentions everywhere

- **Composer.** Typing `@` opens a searchable dropdown of Bots and crews (select, never free text). The chip is stored as `{type:'mention', id}` in the message.
- **In a crew thread:** the mentioned Bot gets the floor (rule 1). `@everyone` gives every member the floor once.
- **In a 1:1 chat with Bot A:** `@B` invites B to chime in here once. B reads the recent context of this thread and replies in it, shown with B's avatar. A sees B's reply on its next turn. B doesn't stay.
- **Bot mentions:** a Bot can write `@Name` in its own message. In a crew this hands the floor (rule 1, within the brakes). In a 1:1 chat it invites that Bot the same way, but only one invite per owner message, to stop loops.

## Bot-to-Bot messages anywhere

These are new tools on the `agents` plugin. The existing crew list context block already tells each Bot who exists.

- **`ask_bot {bot, question}`: synchronous.** It runs the target Bot privately, in a side session with its own persona, memory and tools, and returns its answer as the tool result. This is the existing `task {agent}` delegation, renamed and kept at depth 1.
- **`message_bot {to: bot|crew, text, replyTo?: 'me'}`: asynchronous.** It posts into the target's 1:1 chat, or a crew thread, as a message labelled "from Planner". That wakes the target. With `replyTo:'me'`, the target's reply is delivered back to the sender's chat as a new message, which wakes the sender.
- **Safety:**
  - A message from a Bot is a colleague's request, not an owner instruction. The receiving turn runs with `initiator: 'agent'`, and approvals, outbound holds and vault rules apply exactly as for any turn.
  - Taint carries over: a message sent from a tainted turn makes the receiving turn tainted.
  - Loops are prevented with a hop counter on each chain (max 3) plus rate limits: 10 Bot-to-Bot messages per Bot per 10 minutes, and 30 per hour in total.
  - The owner sees every Bot-to-Bot message in the target chat, and can mute a pair.
- **Routines and quiet runs** can use `message_bot` to hand off ("Mail found an invoice → message Budget").
- **Visible on the frontend (owner requirement): every Bot-to-Bot exchange shows up live, on both sides.**
  - **Sender's chat:** an outgoing card, "→ Planner messaged Budget", showing the text, the target's avatar, a link to jump to the target chat, and a live status: Delivered, then Budget is thinking… (the activity line), then Replied. When the reply comes back it's threaded under that card.
  - **Target's chat:** an incoming message bubble labelled "from Planner" with Planner's avatar, styled differently from the owner's messages. The rail shows an unread dot for the target.
  - **`ask_bot`:** a collapsible card in the asking Bot's turn, "Asked Budget", showing the question, Budget's live activity line, then the answer. Expanding it shows Budget's tool calls the same way subagent cards do. The private side session can be opened read-only from the card.
  - **Crew threads:** Bot messages show as normal bubbles from each Bot, and `@tags` are highlighted chips.
  - **Crew activity:** the crew view has an Activity tab listing every Bot-to-Bot message across Boathouse that involves its members (who, to whom, when, hop count, status), with filters by Bot. There's also a global version under Activity, which already exists as a page.
  - **Muting** a pair or pausing a Bot's outbound messages works from the card's ⋯ menu.
  - Everything is in the transcript and audit log, so nothing a Bot sends to another Bot is invisible.

## UI

- **Rail tile:** an iOS-folder 2×2 grid of member avatars (up to 4 shown, then "+N"), with the crew name under it. Tapping it opens the crew.
- **Crew view:**
  - The header shows the name, a row of member avatars (tap one for your 1:1 with that Bot), a ⚙ for instructions, files and members, and Stop while it's running.
  - Below the header is the crew thread.
- **Creating a crew:** "New crew" from the rail, or drop a Bot on a Bot (from sections). It opens a small name popover. **No Bot editor and no new agent.**
- **Copy:** "Crew" everywhere. Section and group chat wording is removed.

## Rail sections (owner 2026-10-21)

The rail manages itself, in this order:
- **Pinned**
- **Crews** (folder tiles)
- **Recent:** Bots active in the last 7 days
- **Bench:** Bots unused for 30 days, collapsed into one row. Opening it shows them, each with Archive, Merge into… and Bring back. A Bot comes back off the Bench automatically as soon as it's used.

Archiving keeps all of the Bot's data, hides it from the rail and ⌘K default results, and stops its routines (after a confirm that lists them). Section order and collapse state are saved per device. There is no Work/Personal spaces feature; the owner declined it.

## Concierge: the main Bot routes (owner 2026-10-21)

The main Boathouse Bot is the front door.
- On each owner message it answers itself, or routes to the best Bot or crew.
- It decides from the role lines (Bot identity stream) and each Bot's capabilities.
- It routes with `message_bot` (hand off, with the reply coming back into the main chat) or `ask_bot` (quick answer).

The main chat shows a small "→ Asked Budget" card, and Budget's reply appears in the main chat as Budget's bubble. The owner can say "talk to Budget directly" to jump to that Bot's chat.

Routing is visible and can be overridden. The owner can say "you do it" or "ask Mail instead". There's also a Tweaker setting: Concierge routing Off / Suggest only / Auto, default Auto.

Pending items from routed work land in the Agent inbox.

## Tests

- floor: forced mentions, router nobody ends the thread, passes, each brake, Stop
- parallel post ordering
- migration of rooms and sections, and that it's idempotent
- `@` in a 1:1 chat: a one-time invite, no loops
- `message_bot`: hop limit, rate limit, taint carried over, initiator agent, approvals still enforced
- `ask_bot` depth 1
- the composer mention dropdown

## Left out

Bots creating crews or other Bots, nested crews, voice in crew threads, and a lead Bot that plans and splits work (stroke seat). Those come later.
