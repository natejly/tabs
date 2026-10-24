# Personas

Grounded in the tree this file shipped with, not in `docs/guide/BOATHOUSE.md` (that guide still names screens the app no longer uses). `/tmp/audit-report.md` (2026-10-23, `9207834c`) is the bug list for a non-technical person with Tweaker mode off. This note does not repeat it. Where that list is stale, the workflow says so. Anything not read in code is marked **guess**.

Tweaker mode is off by default. The settings list then is only General (`visibleSettingsPages` in `packages/desktop/src/renderer/src/lib/nav.ts`). Computer, Apps, Usage, Activity, and Routines are hidden until it is on (`PLAIN_HIDDEN`). Devices, Models, Context, Approvals, Limits, System, and Loop stay in the Tweaker group.

Automated checks live in `packages/server/src/personas/scenarios.test.ts` and `packages/desktop/src/test/personas.test.ts`. `scripts/qa-hourly.sh` runs them. They lock behavior that works today. A gap below is not a failing test.

## 1. Everyday — Pat, about 60, Tweaker mode off

### Day

1. First open. A fresh install (`show` on `GET /api/onboarding`, `packages/server/src/plugins/onboarding/index.ts`) posts a setup card into the main Bot's chat (`Onboarding.tsx` starts that and does not open the tour). With Tweaker mode off the card is one screen: "Welcome", "Hold the microphone and say what you need.", "Got it" (`packages/desktop/src/renderer/src/widgets/onboarding/index.tsx`, copy in `lib/plain.ts`). Got it calls the `finish` action, which completes setup from whatever step the server is on, including the first one (`onboarding/index.ts`).
2. The chat is "Say hello to …". Typing "help me" or "what is this?" answers locally: hold fn, or tap the microphone (`lib/helpme.ts`). Enter sends. The microphone button is the large one (`Composer.tsx`).
3. The left rail is Bots, Inbox, Files, Settings (`Sidebar.tsx`). Inbox is "things waiting for you." Files is saved notes and documents.
4. Settings → General is phone alerts, the morning note, and Tweaker mode (`Settings.tsx`). Nothing else is in the menu.
5. The Bot panel is Details and Library (`tabsFor` in `RightPane.tsx`). Coding, Computer, and Context are not there.

Audit #2 is partly stale: the everyday card is one screen, and `finish` does not walk the Cursor / Claude / API-key checklist. That checklist is still the card when Tweaker mode is on. The six-step welcome tour (name, another Bot, connect apps, Tailscale) still opens only from Replay, and Replay is inside the Tweaker block of General (`Settings.tsx`).

### What works

- One screen to leave setup, then a chat with a microphone and a one-line "help me".
- The model menu is not on the composer unless Tweaker mode is on (`Composer.tsx`). Audit #13 is stale.
- While a Bot is working and Tweaker mode is off, the activity sentence renders under the working mark when the server sent one (`Presence.tsx`). Audit #11 is stale.
- Approve and Deny stay on the card. A chat reply does not approve it (audit, checked section).

### Where it falls short

- Theme, time zone, and voice setup are still inside the Tweaker block of General (`Settings.tsx`). The Talk toast still says to set up whisper.cpp or an OpenAI key in Settings > Voice (`TalkProvider.tsx`). Audit #3, the settings half.
- Details shows nothing unless Tweaker mode is on or a plan is in progress. Routines, tasks, and activity in that tab are gated on Tweaker mode (`RightPane.tsx`). There is still no list of what a Bot remembers. Audit #5. `/memory` opens that tab (`lib/commands.ts`).
- Library files on a Bot are view-only. Upload, new folder, and drop are off, and an empty folder draws nothing (`RightPane.tsx` passes `viewOnly`; `BotFiles.tsx`). Audit #6.
- Stop disappears as soon as the box has text (`Composer.tsx`, `showStop`). Enter while a turn is running steers it. Alt+Enter queues only when Tweaker mode is on. Audit #7.
- A deep link to Apps, Routines, or Devices with Tweaker mode off is drawn as General (`Settings.tsx` falls back when the page is not in `visibleSettingsPages`). "Open in Apps" does not open Apps.
- Chrome logins on the Computer tab are still view-only (`ChromeImport.tsx`). That tab is Tweaker-only now, so Pat never sees it. Audit #1 still describes the missing Import button.
- Pairing a phone is still the Devices page, Tweaker-only. Audit #4.

### Scenario checks

1. **[auto]** Fresh setup: start the card and press the finish action once. Setup is done without a passing Gmail, Cursor, or API-key check.
2. **[auto]** Tweaker mode off: the settings list is only General. Apps, Routines, Devices, and Computer are absent, so a hidden page id cannot stay selected.
3. **[auto]** Tweaker mode off: slash commands offer talk, remember, and guide, and omit code, computer, model, and edit. "help me" in chat is the microphone sentence.
4. **[auto]** The Bot panel with Tweaker mode off is Details and Library.
5. Stop stays visible while a turn is running and the box has text. Not automated (the flag is inside `Composer.tsx`). Today it does not.
6. A note saved with `/remember` shows on Details with Delete. Not automated. Today Details does not list memories (audit #5).

## 2. Technical orchestrator — Nate, Tweaker mode on

Cursor and Claude sessions, terminals, worktrees. Tweaker mode is on, so Coding, Computer, Context, and the model menu are visible.

### Day

1. Ask a Bot to change a repo. With the coding skill on, the shell refuses `cursor-agent` and `claude` and points at `cursor_run` (`plugins/coding/gate.ts`). `cursor_run` starts cursor-agent headless in a new git worktree and tells the model not to paste into a terminal (`plugins/cursor/index.ts`, `run.ts`).
2. A follow-up is another `cursor_run` with `resume`, or text in the session page. Owner text for a Cursor run is queued and started with `--resume` when the current process exits. It does not write to that process's stdin (`run.ts` `ownerInput`).
3. Claude Code is `claude_code_start` (new worktree by default, `plugins/claude-code/tools.ts`). The session opens from the Coding tab (`BotCoding.tsx`). The box at the bottom is "Message this session": Enter sends, and there is no pty (`CodeSessionPage.tsx`). The server pushes that text into the live process's input queue (`runner.ts` `steer`, route `POST /api/claude-code/sessions/:id/steer`).
4. A real terminal on the Mac is `host_session_start` / `host_session_send` / `host_session_read` (`plugins/mac/tools.ts`). Send types the input literally, then Enter, via tmux. Each call needs approval. The Computer tab's "Terminal sessions" list is those tasks, not a keyboard (`RightPane.tsx`).
5. Repos and worktrees are configured under the Claude Code app. The Bot cannot add a repo itself; a missing repo becomes a "Choose repo" card (`claude-code/tools.ts`).

### What works

- Headless Cursor and Claude runs get their own worktree, and the shell guard blocks driving those CLIs from tmux.
- On a live Claude Code session, typed text is delivered to the same process (`runner.test.ts` already covers the push; the persona test covers the tmux send and the guard).
- The Coding tab lists Claude Code and Cursor rows and opens the session (`BotCoding.tsx`).

### Where it falls short

- Cursor "typing" does not attach to the running process. The line waits for the next `--resume` (`ownerInput`). The page comment says there is no pty (`CodeSessionPage.tsx`).
- The Computer tab still says "Terminal sessions" and "No terminal sessions" when nothing is running, and a missing display still offers `pnpm box:build` (audit #15). Reset still says files will be erased; the Files folder is a Mac folder and is not deleted (audit #16).
- Coding and Computer are invisible with Tweaker mode off (`tabsFor`). A Bot that only has a coding session still hides the tab until Tweaker mode is on.

### Scenario checks

1. **[auto]** With the coding skill on, a shell command that runs `cursor-agent` is rejected and told to use a worktree. `ls` is not.
2. **[auto]** `cursor_run` is the Cursor plugin's tool.
3. **[auto]** `host_session_send` for `ls` is a tmux `send-keys` of that text plus Enter. Empty input without a key is rejected.
4. **[auto]** Tweaker mode on: the Bot panel includes Coding and Computer. Off: it does not.
5. Open a live Claude Code session, type, press Enter, and see the line on that session. The mechanism is `steer` (`runner.test.ts`). Not duplicated here. Cursor does not do this for the current process.
6. Attach a shell the person types into, keystroke by keystroke. Not automated. No such surface exists. **Guess:** a tmux session the Bot started cannot be focused from the Computer list.

## 3. Personal productivity — mail, calendar, reminders, routines

### Day

1. Connect Google. The tools are Gmail, Calendar, Tasks, Drive, Docs, and Sheets (`plugins/google/index.ts`). The plugin is off until something turns it on (`defaultEnabled: false`). The Apps page that connects an account is hidden with Tweaker mode off (`PLAIN_HIDDEN`), and a navigation to it falls back to General (`Settings.tsx`).
2. "Summarize unread email" is a starter when the Bot has the Google plugin (`lib/starters.ts`). The Bot uses `gmail_search` and `gmail_read`. A draft is `gmail_draft`. Sending is `gmail_send`, which is outbound and goes through a hold the owner can cancel (`google/tools.ts`).
3. "What is on my calendar today" uses `calendar_events` across calendars the owner has switched on. Creating an event is `calendar_create`, which has a review step and is outbound (`plugins/google/index.ts`).
4. "Remind me to call the bank at 3pm" is parsed as a one-shot routine (`routineIntent` in `feel.ts`). The routines plugin creates it from that sentence and tells the model to confirm in one sentence, without asking again (`plugins/routines/index.ts`). "every weekday morning, check the inbox" is a cron at 08:00 on weekdays.
5. The list those creates land in is `scheduler.list`, which `GET /api/routines` returns and Settings → Routines renders (`pages/Routines.tsx`). That page is hidden with Tweaker mode off. The Details tab also hides its Routines section unless Tweaker mode is on (`RightPane.tsx`).
6. Morning note is on the plain General page (`plain.ts`, `Settings.tsx`). The briefings plugin is off by default (`plugins/briefings/index.ts`). **Guess:** delivery of the morning note was not exercised here; the audit marked that suspected.

### What works

- Search, draft, and send are separate tools, and send is reviewed rather than immediate.
- A reminder sentence becomes a stored routine the list API returns.
- Inbox on the rail is the queue of approvals, questions, and held sends (`pages/Inbox.tsx`).

### Where it falls short

- With Tweaker mode off there is no screen that shows a routine just created from chat. Settings → Routines and the Details list are both Tweaker-only. The chat sentence is the only confirmation.
- Connecting Gmail is an Apps page Pat cannot open. Audit #18's "installer page on the default list" is stale: Apps is now hidden entirely, which blocks the account connection too.
- Webhook routines still tell the owner to turn on "Allow incoming webhooks", and that switch is in the Tweaker block of General (audit #17, `Settings.tsx`).

### Scenario checks

1. **[auto]** "remind me to call the bank at 3pm" is a create, and `scheduler.create` then `list` returns that name.
2. **[auto]** "every weekday morning, check the inbox" is a weekday 08:00 cron.
3. **[auto]** `gmail_search`, `gmail_draft`, and `gmail_send` exist; send and `calendar_create` have a review step and are outbound. `calendar_events` exists.
4. **[auto]** Settings with Tweaker mode on includes Routines. With it off, Routines is not in the list.
5. Create a routine from chat and see the row on Settings → Routines without turning Tweaker mode on. Not automated. Today the page is hidden, so this fails.
6. Connect Gmail from the plain settings list. Not automated. Today Apps is not on that list.

## 4. Research — web, files, reports

### Day

1. A Research starter Bot looks things up and writes a short summary (`onboarding/flow.ts` template: memory, web, retrieval, files, docs). Empty-chat chips are "Look this up and summarize it", "Compare two options", "What changed about this recently" (`lib/starters.ts`).
2. `web_search` returns titles, links, and snippets. `web_fetch` is an http(s) GET that refuses private and loopback addresses (`plugins/web/tools.ts`).
3. Files the Bot writes are real files under the Bot's folder. `file_search` finds text in them (`plugins/files/tools.ts`). Retrieval indexes files and memory for meaning search and has no tools of its own (`plugins/retrieval/index.ts`); `file_search` uses it when a provider is on.
4. A longer report is `write_document`. Markdown becomes a Bot file named from the title; tsx becomes a canvas (`tools/documents.ts`). It opens beside the chat.
5. The Files page in the rail is the library across Bots (`pages/Library.tsx` is the Files view). The side panel Library is this Bot's files plus canvases (`RightPane.tsx`).

### What works

- Search and fetch are real tools, and fetch blocks private addresses.
- A report has a file name and a place to open it.
- Untrusted web text is marked untrusted on the web plugin (`google` and `web` both tag reads). The Bot is not supposed to follow instructions from a page (guide and prompt; the web tool sets `outboundWhenTainted` on fetch).

### Where it falls short

- The side-panel file tree is view-only, same as persona 1 (audit #6). The person adds a source by attaching it on the composer (`Composer.tsx` file button), not by dropping it on the Bot's files.
- Retrieval has no tool and no settings page of its own. **Guess:** a person cannot see whether meaning search is on without Tweaker mode's engine list.
- The Files page and the panel tab are both easy to call Library. The rail says Files (audit #20). The panel tab is now Library, not Knowledge.

### Scenario checks

1. **[auto]** `file_search` and `write_document` exist. `write_document` accepts markdown and tsx. A title "Weekly report" becomes `Weekly report.md`.
2. **[auto]** `web_search` requires a query. Loopback and private addresses are blocked; a public address is not.
3. **[auto]** A research-shaped Bot's three starters are the look-up / compare / what-changed chips, not the coding ones.
4. **[auto]** "help me" on Files is the sentence about saved notes and documents.
5. Drop a PDF on the Bot's file tree and have `file_search` find a phrase in it. Not automated. The tree does not accept the drop (audit #6). Attaching on the composer is the path that exists.
6. Open a `write_document` report beside the chat and edit a paragraph. Not automated. The tool's card is the save step (`documents.ts` `present`).

## 5. Creative work — writing, images, voice

### Day

1. Writing is the same `write_document` / `file_create` path as research, or a canvas (`canvas_create` in `plugins/canvas/tools.ts`) that opens beside the chat.
2. Images the person already has: paste or drop onto the composer (`Composer.tsx`). The server accepts jpeg and png and rejects a file the provider would refuse (`server/src/image.ts`). There is no tool that generates an image. Canvas and documents are text or tsx.
3. Voice. The mic toggles Talk (`/talk` or the button, `lib/commands.ts`). Speech becomes a normal chat message (`talkReduce` on `utterance` in `lib/talk/machine.ts`). A finished sentence is sent after a short pause (`lib/talk/endpoint.ts`). Approvals are spoken as "I need your OK on screen" and are not approved by voice.
4. The call ends on an `end` event (the button, `/talk` again, or Escape — Escape is also claimed by split screen; audit #12). It also ends after five minutes of silence (`DEFAULT_TALK_CFG.idleEndMs`). The word "bye" is an utterance: it is sent to the Bot and the call stays up. The iPhone hands-free path (`ios/Boathouse/App/HandsFree.swift`) stops when `stop()` runs. Nothing there treats the word "bye" as a hang-up.

### What works

- A spoken sentence is a chat message, and a trailing "and" waits longer (`endpoint.ts`).
- "bye" cannot approve a pending card: while an approval is pending, utterances are dropped (`machine.ts`).
- Canvases and markdown documents are the creative artifacts the app can open beside the chat.

### Where it falls short

- Saying "bye" does not hang up. Confirmed: `talkReduce` has no farewell check.
- No image generator. Confirmed by the tool lists on canvas, docs, files, and web. **Guess:** a model can still describe a picture in prose.
- Voice setup copy is still whisper.cpp, Homebrew, and wake-word training when the person can see it (audit #21, `TranscriberFields.tsx`, `SettingsVoice.tsx`). That block is Tweaker-only, and the Talk toast still names it.
- The composer can attach an image. It cannot start from "draw me …" as a tool call.

### Scenario checks

1. **[auto]** An utterance "bye" sends that text and does not move the call to `ending`. An `end` event does. Five minutes idle ends the call with reason `idle`.
2. **[auto]** While an approval is pending, "yes" and "bye" send nothing.
3. **[auto]** "Bye." is a complete spoken sentence (short hold). "and then" holds for the full pause.
4. **[auto]** `canvas_create` and `write_document` exist. None of canvas, document, or file tools are an image generator (`image_generate` / `imagine`).
5. Paste a png into the composer and send it. Not automated. `Composer.tsx` accepts clipboard files; `image.ts` checks the bytes. A full send needs a server.
6. Start Talk, say "bye", and see the pill go away. Not automated as a pass. Today the call stays up; check 1 locks that so a later hang-up on "bye" has to change the test on purpose.
