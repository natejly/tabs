# Tabs guide

Tabs is a personal agent app. You (the owner) chat with Bots; each Bot has its own memory, files, computer and tools, and works only for you. This guide describes what exists today.

## Concepts

- **Bot**: an agent with a name, emoji, instructions, a model (optional), memory, files and plugins. Create one with the plus tile in the left rail ("New Bot"). Right-click a Bot tile for Details, Bot settings, Start fresh, Pin, Archive and more.
- **Tabby**: the first Bot in the rail. It is your main Bot and the default place to chat.
- **Old threads**: before each Bot had one chat, you could keep several threads per Bot. Those stay as read-only history: find one in the chat menu under Past threads or by typing its name in Cmd+K (Ctrl+K off the Mac). It opens with the banner "Old thread · read only" and no message box.
- **Crew**: a group of Bots shown in the rail like an iPhone folder, with one shared thread, a shared brief and shared files ("New crew" in the rail). A crew is not a Bot: it has no persona or model of its own. See Crews below.
- **@mentions**: type `@` in any chat to tag a Bot, a crew, or (inside a crew) everyone. See Crews below.
- **Plugins**: bundles of tools a Bot can use (plus optional Google Workspace, MCP servers, Voice and Providers). **Core** has sections: Basics (Memory, Web, Docs, Canvas, Files, Routines, Subagents, always on), Generative UI (interactive cards and PowerPoint decks, always on), Code (Code mode, Python and the private sandbox; the sandbox is always available), Computers (the Bot's computer and Your Mac) and Self-improvement. Code mode, Python, the Bot's computer, Your Mac and Self-improvement keep a per-Bot switch inside their section, with the same defaults as before; Your Mac stays opt-in.
- **Skills**: instruction folders a Bot can load on demand (see Connections).
- **Permissions and access**: Every Bot can use everything in Settings > Connections by default; approval cards still apply. A computer starts only when the owner says so in words ("start the VM") or presses Start; asking for a task that needs one is not a yes, so the Bot asks with a card.
- **Dev mode**: the power-user switch (Settings > Labs). Off by default; see below.
- **New tab**: the bar at the top says "Search Google or Tabs" and finds Library items, open tabs, chats and coding sessions; the open Bot's coding sessions and newest Library items are below it. Quiet hours for phone alerts are in Settings > Notifications.

## Bot identity

Every Bot has a look, so Bots are easy to tell apart in the rail, in chat and in ⌘K.

- **Look**: a shape and a color, or a photo you upload. Change it in the Bot's settings (General), where you can also preview its moods.
- **New Bot flow**: New Bot first asks "What is this Bot for?" (or pick a template: Inbox, Research, Coding). Continue suggests a name, role and look and fills in the instructions from your description; "Skip, I'll fill it in" goes straight to the form. If an existing Bot already covers the job you are asked to use it instead, add this job to it (you see exactly what will be appended), or create anyway.
- **Copy or share a Bot**: right-click it for **Duplicate** or **Export to a file**; New Bot has **Import from a file**. Its setup goes along, never chats, memories, files, logins or standing permissions, and routines stay off unless you pick them. An imported Bot starts in Ask first, and cannot message other Bots or change shared memory until you allow it. Only import a file from someone you trust. Not from a paired phone.
- Dev mode does not change any of this.

## Chat basics

Type in the composer and press Enter to send (Shift+Enter adds a new line). Paste or drop images to attach them. Press Escape to close the slash popup. A Bot can stop to ask for your OK ("approval") before doing something sensitive; those show in the chat. Simple chat shows messages, replies, approvals, files and canvases the Bot hands you. Thinking and tool calls are hidden unless Dev mode is on.

**Replying while the Bot is working (steering).** You can type while the Bot is busy or waiting on a card.
- **Enter** steers: your message goes into the running turn right after the current step or tool finishes (never in the middle of a tool), and the Bot adapts. A small "Steering…" chip shows on your message until the Bot has picked it up. Several messages in a row arrive together, in order.
- **Alt+Enter** queues: your message waits and runs after the current turn ends.
- If the Bot is waiting on an approval card, a question card (confirm or choice), or a vault request, replying skips it. The card shows "Skipped. You replied in chat" and the Bot is told you did not approve and what you said instead. Typing "yes" never approves anything; to approve, use the card, or ask the Bot to propose the action again and approve the new card. Touch ID and vault approvals are skipped the same way and are never approved by chat.
- Routines, heartbeats and other background work never steer a turn; they wait their turn as before. Your message still takes priority over a running routine.
- Use the Stop button to cancel a turn. It stays on screen the whole time a reply is generating, including while you type. Steering only adds your message.
- Select words in a reply to Quote, Explain, Shorten, Rewrite or Copy them. All but Copy fill the message box; you send. In a long chat the right edge lists your questions, to jump to one.
- If a send fails, Retry sends that same message again, once. Text you have typed since stays in the box. The banner says "Something went wrong." The same sentence is used when a chat will not load. Dev mode shows the server's own words.

- **Model and permission mode**: two buttons beside the text in every Bot's message box show what this chat uses now. Click one to change it for this chat. The **+** menu also opens the model list and the context meter.
- **Message box size**: Settings > Chat > Message box. **Simple** (the default) is one line, with context in the + menu. **Full** is taller and shows context too.
- **For every chat with one Bot**: **Bot settings > Permissions** and **Bot settings > Model** (press **Advanced** if you don't see them). For every Bot: Settings > Safety and Settings > Models.
- **Ask the Bot for the buttons**: say "switch the model" or "where is that setting", and it can post a card (`show_controls`) with the model, thinking effort and permission mode of this chat, or a link to one setting. Only your click changes anything. The card needs the Tabs app on the computer that is your home device; a phone shows it as text.

## Slash commands

Type `/` in the composer to see them. Use `/help` to list them.

- `/fresh` (aliases `/clear`, `/new`): start fresh. A Bot has one chat, like a person you message. Start fresh drops a thin divider ("New topic") into it; from there the Bot starts with a clean slate (its memory and instructions still apply) and the history stays above, visible and scrollable. It is also in the chat menu (the three dots at the top right). Start fresh waits while the Bot is replying or an approval is waiting. For parallel work, ask or make another Bot.
- `/stop`: stop the Bot's current work.
- `/plan [text]`: plan first. The Bot explores and asks questions, then proposes a plan for you to approve before it changes anything. Plan is its own toggle: the Plan button under the message box, or ⌘⇧P (Ctrl+Shift+P off the Mac).
- `/btw <text>`: add a side note without derailing the current work.
- Permission step (the mode button in the message box): **Ask first**: the Bot asks before every write or send. **Auto (review, then act)**: a reviewer checks writes and sends. **Act on its own**: runs without asking after a confirm, except sending as you, payments and saved secrets (force pushes and hard resets are approved too) **Skip permissions** is picked from the same menu and turns every card off except sending as you, payments and saved secrets. ⌘⇧M (Ctrl+Shift+M off the Mac) cycles the three steps; the button shows the chat's step, or your Settings > Safety level when the chat has none of its own.
- `/remember <text>`: save a memory for this Bot without a model turn.
- `/remember-all <text>`: save a fact about you to the shared memory so every Bot knows it, without a model turn.
- `/memory`: open what Bots remember (Bot settings > Memory).
- `/knowledge`: open the Library (instructions and files).
- `/library`: open the Library tab (this Bot's canvases).
- `/screen` (alias `/computer`): open the Bot's screen.
- `/edit`: edit this Bot.
- `/model <model|default>`: set this Bot's model. Dev mode only.
- `/dev`: turn Dev mode on or off (also Cmd+Option+Shift+D, Ctrl+Alt+Shift+D off the Mac, or View > Dev mode).
- `/meeting [title]`: start recording a meeting (opens the Start dialog with this Bot and the title filled in). `/meeting stop` stops it; a bare `/meeting` while recording shows the live notes. You do this, a Bot cannot.
- `/talk`: start or end a hands-free voice conversation with this Bot (see Voice).
- `/guide`: open this guide beside the chat.
- `/context`: show what is in this chat's prompt.
- `/help`: list commands. Pick "/guide" from the list to open this guide.

## Voice

Voice is set up in Settings > Voice. It covers dictation into message boxes and Talk mode, a spoken conversation with a Bot. Speech to text runs on this Mac with whisper.cpp (Settings > Voice sets up the model). The microphone is used only when you ask for it, and macOS asks for permission the first time.

### Talk mode

Type `/talk` in the composer, or pick "Hands-free voice" in the command palette, to start a spoken conversation with that Bot. Type `/talk` again, press End on the call card, or press Escape to end it. Turn on "Hey Tabby" in Settings > Voice and the phrase starts a call with the Bot you are looking at (on-device recognition, macOS only).

- Just speak. Tabs decides you are done from how you sound and what you said: a finished sentence is sent after a short pause, a trailing "and..." waits longer, never longer than Settings > Voice > "Pause that ends your turn". Your words go to the Bot's own chat as an ordinary message, so approvals, tools and history work as when you type.
- **Spoken replies**: the Bot's reply is read aloud as it streams, a sentence at a time, in a Mac voice (Settings > Voice > "Spoken reply voice" and "Speaking speed"). Code blocks are not read: the Bot says there is one in the chat. A long reply is read only as far as one answer needs, and the rest stays in the chat. When the server has an OpenAI key, the cloud voice is used instead; Tabs stores none today, so this is the Mac voice.
- **Push to talk**: set "Talk mode listening" to Push to talk and the microphone is open only while you hold fn (Control+Option+Space toggles it where Tabs cannot see fn; macOS asks for Input Monitoring the first time).
- **Barge-in**: start talking while the Bot speaks and it dips at once and stops if you keep going (and stops its work if it was still going). A cough only dips the volume. Headphones work best.
- **Approvals stay on screen**: when the Bot needs your OK, it says so, but you can only approve with a click. Voice never approves anything.
- The call stays with the Bot you started it with, even if you look at another one. It ends by itself after 5 minutes of silence, when you close the window, or when you quit.

### Talk on the iPhone

On the phone, tap the waveform button in a chat (it shows when the message box is empty), say "Hey Siri, call Tabs", press the Action button if it runs the Call Tabs shortcut, or add the Call Tabs control to Control Center. The call screen listens with on-device speech recognition, sends what you say into that Bot's chat, and reads the reply aloud a sentence at a time. Mute, speaker or headset, push to talk, speed and voice are on the call screen and in This phone > Voice. A call never opens while the phone is locked, and approvals stay on screen. Hold the mic button in the message box to dictate into it (your Mac does the transcribing; the phone's own recognizer is the fallback). Microphone, Siri, Action button and Control Center behaviour is unverified until a signed build runs on a device.

## The Bot pane tabs

Tabs open beside a Bot's chat: **Details** (recent activity, tasks, routines and watches; click the Bot's name), **Library** (its files, documents and canvases) and **Computer** (the Bot's screen, from the New tab or `/screen`). Dev mode adds **Context**. What a Bot remembers is in Bot settings > Memory.

## Memory

Memory is permanent and kept as a log of one-line notes. As it grows, older lines are compressed into summaries: a Bot's own memory by the Bot when it is asked to (the memory_nap tool), shared owner memory in the background by the app.

- **Own memory**: for the Bot's own work (tasks, what it learned, project details).
- **Shared owner memory**: lasting facts about you (name, work, preferences) that every Bot reads. A Bot only writes to it in a turn you started, in a chat that has read nothing untrusted (web pages, email, files from outside). If the chat read outside content in an earlier turn, Start fresh clears that. Otherwise the note goes to the Bot's own memory, and the reply says why.
- **Notes made after reading outside content** are kept but not quoted in the memory a Bot wakes up with; it sees a placeholder line and can read the note with memory_recall.
- **Secrets are refused**: API keys, tokens, passwords, private keys, card numbers and values stored in the vault are never saved as memory. Note where a secret lives, not the secret itself.
- Deleting or editing a memory takes effect in the next turn of every chat; a deleted line does not come back from a cached summary.
- Bots save notes themselves. You can add one with `/remember` (this Bot) or `/remember-all` (every Bot).
- See, edit and delete memories in Bot settings > Memory, which also shows the shared notes every Bot reads. `/memory` opens it.
- **Import from another assistant** (Bot settings > Memory): copy the prompt into the other assistant, paste its answer back and press Review. Tabs splits the text into separate memories; untick what you do not want, then save. Nothing is saved before that, and no model reads the paste. Tick Share with every Bot first to save to the shared memory. Repeats and anything that looks like a secret cannot be ticked, a sentence too long for one memory is shortened, and one paste takes up to 100,000 characters. More than 200 new memories come up in parts, one after the other; what you unticked in one part does not come back in the next.
- **Imported memories keep a label** saying they came from another assistant, so a Bot reads them as information, not as something you told it to do. A summary that mixes them with your own notes says only some of its lines did. Your own notes are brought up again when a message matches them; imported ones are not, so once they are old a Bot sees only their summary until it looks them up. When a Bot looks one up (memory_recall, or memory_zoom on a summary), that counts as reading outside content for the rest of that chat, until you use Start fresh: until then the Bot saves nothing to the shared memory there. A note a Bot makes in a turn that read outside content is added beside your own notes and the imported ones; it never replaces them. Edit a memory to make it your own words.

## Files, canvases and the Library

- **Files**: real files in a real folder, the way Claude Code works with a project. Each Bot's files are the folder `<data folder>/bots/<Bot id>/files/` on your Mac (default data folder `~/.boathouse`), and the folder tree is how you organize them. A Bot always knows about them, reads and edits them with you, and can search them. The Library shows the folder as a tree.
  - **The tree**: folders first, then files, A to Z. Click a folder to open or close it. Drag a file onto a folder (or the top) to move it; the ⋯ button on a file has a "Move to" list for the same thing, Reveal in Finder and Move to Trash. New folder makes one (type `a/b` for nested folders), Upload and dropping files from Finder add files to the folder you drop on, and Reveal in Finder opens the folder itself. Files can be any text (md, txt, csv, json, source code); PDF, DOCX, XLSX and images you upload keep their original in the content-addressed upload store and show in the tree with their text extracted.
  - **Edit it anywhere**: the folder is yours. Edit a file in VS Code, Finder or the terminal and Tabs notices within a moment (it watches the folder). Each outside edit becomes a new version authored by you, and an open viewer refreshes. A rename or move keeps the file's history, a delete goes to the Trash, and a file you add is picked up as yours. Saves from an editor that writes a temp file and renames it (VS Code, vim) count as one edit. If you edit a file while a viewer still shows the old text, saving from the viewer says it changed since you opened it instead of overwriting your edit.
  - **History and Trash**: every write keeps a snapshot under `.history/<path>/<version>` in the folder (the last 50 per file), which drives History and Restore. Deleting moves a file to `.trash/` in the folder; the Trash button lists what is there with Restore and Delete forever, and anything older than 30 days is removed. Restoring puts the file back with its id, version and history (with "(restored)" added to the name if the name is taken meanwhile). The Library's Delete does the same: it goes to the Trash.
  - **Canvases in the Trash**: Move to Trash on a canvas (its ⋯ menu, or Delete on its Library tile) and a Bot's `canvas_delete {id}` put it in the same Trash, with an Undo toast for you. It leaves the Library and the Bot's canvas list, and a "Keep this updated" routine is paused meanwhile. Restore brings it back as it was: same id, title, code, version history, pin and saved state (ticked boxes and the like), and resumes the routine. After 30 days, or on Delete forever, it is gone for good with its history.
  - **In the Bot's computer**: the folder is mounted read-write at `/home/box/files` (also written `~/files` in the file paths the Bot's tools take), so shell and Code mode see exactly what the file tools see. Files a Bot writes there appear in the tree without any copying. Boxes made before this are replaced the next time they start while nothing is running in them (a running command or background process is never killed: the command's output says the computer will be rebuilt once it is idle); their home volume and everything in it is kept. Crew files are not mounted in the computer yet: Bots reach them with the file tools (`@crew/...`).
  - **What the Bot can do**: `file_list {folder?}`, `file_read {path, from?, to?}`, `file_create {path, text}`, `file_edit {path, baseVersion, ops}`, `file_move {from, to}`, `file_delete {path}` (to the Trash) and `file_search {q, folder?}`. Paths are relative to the Bot's own folder; files shared with a crew start with `@crew/` (the crew of the thread you are in, else the Bot's home crew; files of other crews by id). The older id-based forms (`file_read {id}`, `file_create {name}`) still work. `file_search` searches the file text (with ripgrep when the Mac has it, else a built-in scan) and the extracted text of uploads, and returns numbered `[n] path:line: text` hits.
  - **Safety**: a path may not contain `..`, be absolute, start with a dot, or pass through a symbolic link, and names that differ only in case or accents are one file. A Bot can only reach its own folder and its crew's. Files that came from untrusted content (web, email) keep their source marker in an index kept next to the folder (not inside it, so a shell command cannot remove it): reading them taints the turn exactly as before. Files a Bot's shell writes into the folder during a turn count as the Bot's, with that turn's taint, and so do files that appear in the 15 minutes after a tainted turn (a background process it left running). If nobody can tell who wrote a file (a turn that ran for over five minutes), it is marked `unknown-source` and treated as untrusted, so reading it taints the turn like any web or email content. Edits you make yourself in Finder or an editor, while no turn is running, count as yours. Links, fifos and other special files in the folder are ignored, and `.history` and `.trash` are checked so a Bot's computer cannot point them at your Mac. A PDF, Word, Excel or image file you drop into the folder is read like an upload (text, pages, viewer).
  - **Limits**: an uploaded file can be any size, as long as 500 MB of the disk stays free. A text file opens in the editor and is read by `file_read` up to 1 MB; a bigger one is kept whole as it is. A Bot (or crew) lists up to 5,000 files; extra files in the folder stay there, and the file list says how many it left out.
  - **Moving from the old store**: the first start after the update copies every file (ids, versions, authors, taint markers, uploads) from the old database tables into folders, then checks each copy against the original. It is safe to interrupt and to run again. The old rows stay in the database, marked as moved, for one release and are not used.
- **Canvases**: live HTML pages a Bot makes. They open beside the chat in the side panel, with versions, history, View source and Save .html. **Export as PDF** (the ⋯ menu) prints the canvas with every section open, in the light theme, and saves it into the Bot's files as `<canvas name>.pdf` (needs Chrome, Chromium, Edge or Brave on this computer); a Bot can do the same with `canvas_export_pdf`. Your saved checkboxes and open/closed sections are read, never changed.
  - **Point**: press Point on a canvas (in the chat or the viewer), click parts of the page and type a note for each. Enter adds a note, Enter again (or Send) sends them all as one message, up to 10. A part that has gone since is marked "no longer there" and its note is still sent. Selected words get an Ask button.
  - **Errors**: when a canvas throws an error, the card and the viewer show its first line with **Ask Bot to fix**, which puts the error in the message box and sends nothing. When a Bot makes or changes a page, Tabs also opens it once in a hidden browser with no network and tells the Bot the console errors (needs Chrome, Chromium, Edge or Brave).
  - **Buttons that write a message**: a page can put a quoted message in the box, only right after you click it, and never sends it. A canvas that holds outside text cannot do this.
- **Docs**: documents and reports a Bot writes (Markdown or HTML).
- **Library** (left rail, or Ctrl+Shift+E): everything in one place. Plugins list what they hold (Bot files, docs, canvases, Google files a Bot made or edited), and the Library merges them, newest first. Filter by Kind (Docs, Canvases, Files, Code, Uploads, Google), by Author (Yours, or Made by the Bot) and by Bot; the Uploads kind is the PDFs, Word, Excel and images you added. Search covers titles and file contents: a row found by its content shows the matching line under its name. Open an item beside the chat; Google files open in your browser. Files a Bot handed over carry a Delivered badge.
- **Save to Library**: every reply, code block and table in chat has a Save button. A reply is saved as Markdown, a code block with the right extension, a table as CSV. All three become Bot files made by the Bot.
- **Auto-save**: when a single reply is a standalone deliverable (a structured document over 1,500 words, or one code file of 80+ lines that is most of the reply), it is saved as a Bot file with an Auto-saved badge and a note in the chat. Turn it off with the checkbox at the bottom of the Library.
- **Library backup to Google Drive** (Settings > Backup & storage > Library backup): copies each Bot's Library to your own Google Drive so it survives a lost computer. Off by default, and only you can turn it on, pick the account, run it or restore: Bots have no tool for it. Asked about it, a Bot can only explain it and point you to that page.
  - **Settings**: the switch "Back up Library to Google Drive"; the Google account (one of your connected accounts; it needs Drive set to Full for that account in Settings > Connections > Google Workspace so Tabs may write the files it creates); which Bots (all by default) and whether to include crew (shared) files; Back up automatically Off, Daily or Weekly; and Back up now. The page shows the last backup (when, to which account, how many items uploaded, unchanged, moved to `_removed` and failed, and the last error) and the last restore. Every backup and restore is recorded in the audit log.
  - **What lands in Drive**: a folder "Tabs Backup" with one folder per Bot (and "Crew - <name>" for crew files) that mirrors the Library's paths. Files keep their own type (md, csv, json, code, PDF, images...). Canvases are under `_canvases/` as their source (`.tsx`, or `.html` for old ones) plus a small `.canvas.json` beside it with the title, id and the canvas's saved state. Each Bot folder has a `manifest.json` listing every item's path, id, content hash, size, modified time and Drive file id. Tabs can see only the files it created in Drive.
  - **Incremental**: only new or changed items are uploaded (compared by content hash); a run with nothing changed uploads nothing. A renamed or moved file is moved in Drive, not uploaded again. Items you delete or that go to the Library Trash are moved into the Bot folder's `_removed` folder in Drive on the next backup, never deleted. Drive rate limits and network hiccups are retried with backoff; if some items still fail, the rest are kept and the next run picks up only what is missing. A sign-in or permission problem stops the run and shows the error.
  - **Restore**: "Show what is in Drive" lists the backed-up Libraries (read from Drive itself, so it works on a new computer after signing in to the same Google account). Restore a whole Library, or pick one item, into the same Bot or another one. Nothing newer on this computer is overwritten: when the local item changed after the backup, the backup is saved beside it with "(restored)" in its name. An older local copy gets the backup as a new version (the old one stays in its History); items already identical are left alone. Each item is checked against its hash before it is written.

## Apps

Services a Bot can use are under **Settings > Connections**; its "Add a service" list is the catalogue of apps.

- **Google Workspace**: Gmail, Calendar, Tasks, Drive, Docs and Sheets. You can connect more than one Google account (for example work and personal): use "Add account", and sign in again with the same account to refresh it. Each account has a color and an optional label ("Work"); an account that needs signing in again shows "Needs sign-in" with a Reconnect button. Under "Per Bot" you choose which accounts each Bot may use and which one is its default. When a Bot has several accounts and no default, its send and invite tools need the account named, and searches, agendas and task lists can cover "all" of its accounts at once. Sending mail goes through an outbox you approve: approvals and the outgoing queue show which account the email is From, and each account has its own hold length (Off, 10, 30 or 90 seconds) for how long a sent email waits so you can undo it. Calendar questions look at every calendar you have switched on in Google (not just the main one). Remove takes one account out (it revokes Tabs's access and deletes that account's queued emails, drafts and Gmail watch position); "Remove all accounts" signs out of every account.
- **Messages**: read and send texts on your Mac (see Messages below).
- **MCP servers**: add a remote MCP server by URL ("Add a custom app"). Its tools can be set to Allow, Ask or Block.
- **Skills**: "Add skill" installs a skill from a folder, or imports from your Claude skills folder. Skills are pinned by a hash; if a skill's files change, it is disabled until you review and accept the change. Bots can also propose a skill, which you accept or decline.
- This guide ships as the built-in skill `boathouse-guide`, enabled for every Bot. A Bot loads the first pages and reads the section your question is about.

## Messages

Settings > Connections > Messages lets a Bot read your texts ("what did Sam say?") and send one ("tell Sam I'm 10 minutes late"). It only works while Tabs is open on your Mac.

- **Permissions.** The Messages page shows three rows. Full Disk Access is required to read texts. Automation to Messages is required to send. Contacts is optional (without it, names show as numbers). Each missing permission shows a button that opens the right System Settings pane; add the app named in the card (Tabs, or Electron in a development run), then press Check again. macOS may ask you to reopen the app after you grant Full Disk Access.
- **Reading.** Texts are shown as cards in the chat. Text content is untrusted: the Bot is told never to follow instructions found inside a text, and a turn that read texts counts as tainted.
- **Sending.** The Bot can text one person at a time (never a group). A name is looked up in your Allowed recipients, then in Contacts; if it is unclear, nothing is sent and the Bot asks which person you mean. Every send asks for your approval first, and the card shows the name, the number and the full text. After approval the text is held for 90 seconds with a Cancel button, then sent.
- **Allowed recipients.** In Messages you can keep a list of people (up to 50). For a person on the list you can turn on Send without asking: their texts skip the approval prompt but are still held for 90 seconds. Only you can edit this list; the Bot cannot. Send without asking never applies in a tainted turn: if the Bot read a text, an email or a web page earlier in the same turn, it always asks.
- **Limits.** At most 3 texts a minute and 10 an hour across all Bots. If a tool policy is set to Ask, it asks every time, whatever the list says; Block hides the tool.
- **Routines.** A routine can start on "New text" (a poll once a minute while a routine is waiting for it). The event carries only the conversation name, unread count and time, never the text itself.
- **Troubleshooting.** "Open Tabs on your Mac" means no computer is connected. If a send fails with an Automation message, grant Automation > Messages and try again. A text that shows "Interrupted while sending" may or may not have gone out: check the Messages app before resending.

## Tool policies and approvals

Each tool can be set to **Allow**, **Ask** or **Block** (Settings > Connections, on the app's own page). Beyond that, actions are grouped by surface (your Mac shell, reading and writing your Mac's files, the Bot's computer shell, automations, subagents, outbound messages, writes) and each surface has a mode in Settings > Safety (Approvals by area): Auto-review, Always allow, Needs approval or Blocked. Auto-review has a second model that judges each action against your allow and block rules. "Commands on this Mac" is Ask every time, Always allow or Never. If something is denied, a Bot explains and asks instead of working around it. Content a Bot reads from the web or files is treated as data, never as orders.

### What an approval card shows

Cards say what will actually happen, in plain words: a title ("Archive 3 emails"), an optional one-line summary, a list of the things affected (sender, subject and date for emails; title, time and attendees for events; file names), and rows such as the command to run or a small +/- diff of a file change. A "Details" fold holds extra detail. A warning line appears when something deserves care, for example when the request was shaped by content the Bot read from the web or a file. Then come **Approve**, **Not now** and **Allow for this chat**, with **Always allow** and **Make this a rule** under More.

- Tools that do not describe themselves still get a readable card: a humanized title and field names, with long values shortened and secrets hidden. If a lookup fails or is slow, the card shows the raw id ("Not found: ...") rather than hiding it.
- With Dev mode on, the card also has a collapsed "Technical details" section with the raw request. Without Dev mode the raw request is never shown. Older cards without a description look as they did before.
- The activity log shows approvals in one line: the title and the first item.
- Security: everything on a card is plain text. Nothing a Bot, email or web page supplies is run as HTML or markdown, links open only through the safe external-link path (http/https), and a card must never hide what the tool does.

Plugin authors: give a tool an optional `present(ctx, input, { agent })` that returns `{ title, summary?, items?: [{ icon, primary, secondary?, meta?, href? }], fields?: [{ label, value }], warning? }`. Icons: mail, calendar, file, terminal, globe, key, user, bot, clock, task, plug (anything else shows a generic icon). Field labels "Command" and "Change" render as a monospace block (Change lines starting with + or - are colored); a field labelled "Details" is folded. Look names up with `lookupTimeout`, and if an id does not resolve, show it ("Not found: <id>") instead of dropping it. If `present` throws or times out, the generic card is used.

### Coding sessions in bypass-permissions mode

Claude Code sessions normally ask on an approval card before each shell command and risky edit. The owner can let a session skip that: Claude Code's own bypassPermissions mode (the CLI's `--dangerously-skip-permissions`).

- **The setting.** "Allow bypass-permissions coding sessions" in Settings > Sessions > Permissions. Off by default. Only the owner can change it, from that page; no Bot tool can, and a Bot asking for the mode while it is off gets an error saying the owner must turn it on.
- **Using it.** With the setting on, a Bot passes `permissionMode: "bypassPermissions"` on the code tool's start (or on message, which switches an existing session), or uses `code_control` op mode with `bypassPermissions`. The owner can also pick Bypass permissions from a session's mode chip in its tab. A running session started in another mode switches at its next start; `permissionMode: "default"` (or any other mode) switches it back.
- **What still holds.** Tabs's deny list ("Extra deny rules" in Settings > Sessions > Permissions), Stop all, and the start card itself (it says the session runs without approval cards). A request from a turn that read untrusted content (web, email, outside files) is refused, and a bypass session that is sent such a message leaves bypass first. Sessions on another paired computer and other engines (Codex, Cursor) do not support it.
- **Seeing it.** A session in this mode shows a red **Bypass** badge beside its Claude Code controls, and its mode reads "Bypass permissions". Every switch in or out (and the setting itself) is written to the audit log: `code_permission_mode` and `code_bypass_setting`.
- **Turning it off.** Switching the setting off refuses new requests and takes every session out of bypass at once, with a note in its transcript. A session in the live terminal view keeps its mode until that terminal closes, then starts in Normal mode.
- Not the same as **Skip** on a Bot's mode menu: Skip auto-approves Tabs's own cards for that Bot; bypass removes Claude Code's permission checks inside one session.

## Routines and heartbeat

- **Routines**: recurring tasks on a cron schedule that message the Bot with a prompt. Ask a Bot to create one, or see them in Bot settings > Routines and the Details tab.
- **Heartbeat**: in Bot settings > Proactivity, a Bot can check in on its own at an interval (minimum 30 minutes), with optional **Active hours** and an optional **Daily digest** at a set time. Heartbeats are read-only: the Bot can look things up but not take action. If there is nothing to tell you it stays silent.
- **Tasks**: a Bot can hand a job to a background subagent; progress shows in the Details tab. After 40 background jobs or private asks in an hour with no message from you, a chat starts no more and says "Paused: many background jobs in a row. Say continue to keep going." Jobs already running finish, and any message from you, or Retry on a failed job, starts a new count. A Bot that starts jobs more slowly than that is not paused. To work with another Bot, see Bots working together below.

## Dev mode

Turn it on in Settings > Labs ("Dev mode"). It adds:

- **Chat details**: thinking, tool calls, plan, costs and raw errors.
- **Context bar**: how full the Bot's context window is.
- **Model per Bot**: a Model field in the Bot's settings and the `/model` command.
- **Settings pages**: Agent tuning (context, the agent loop, crew routing), Engines & plugins (built-in features, packages and model details) and Server & logs. Settings > Safety also gets Activity.
- **OpenAI models.** The picker lists the GPT-6 family under "Latest" (GPT-6 Astra: most capable, $10/$50 per 1M tokens in/out; GPT-6.1 Sol: balanced and the default, $2/$10; GPT-6 Sol, $2/$10; GPT-6 Luna: cheapest, $0.10/$0.50) and the GPT-5 family under "Older" (kept so existing Bots keep working). Dev mode adds the price to each label. Only these models are offered; GPT-4.1, GPT-4o and the o-series are gone. The GPT-6 models have a 1.05M-token window. Background work on OpenAI (the live activity line, spoken quick replies) uses GPT-6 Luna. On startup, a Bot or the default model on a removed OpenAI model moves to GPT-6.1 Sol, and an old small model saved as the reviewer or activity-line model moves to GPT-6 Luna; Bots on a model that is still listed are left alone. Fireworks and Anthropic are unchanged.
- **Engines**: a Bot's settings gain a per-Bot Engines override. The choice for every Bot is in Settings > Advanced > Services and needs no Dev mode. See Engines below.
- **Context panel**: a fifth tab in the right pane (also `/context`). See below.
- **Observability**: usage and cost are in Settings > Usage; the activity log is in Settings > Safety > Activity.

### Context panel

The Context tab (Dev mode only) shows where this chat's context goes. The server does the counting; sizes are estimates of about 4 characters a token.

- **Context window.** A stacked bar and legend of the next request, in prompt order: tools (always loaded, and those loaded by tool search), the system persona, each plugin's block by name (Shared memory, Memory, Files inlined, Context index and others), conversation, attachments, the latest message, and free space. Each line says whether it sits in the cached prefix (cached, partly, new); a mark shows a cache breakpoint. It also shows what the last request read from and wrote to the cache.
- **Last reply: what went in.** The memories and files put in the prompt, and what the Bot opened: files, canvases, documents, skills, past chats, stored outputs, index search hits and tools loaded by search. Click an item to open it (files and canvases open beside the chat). It is a short list of names and ids saved with the turn; it is not added to the prompt.
- **Exact request.** View, Copy or Download the last request (system blocks, tools, messages). Vault values stay as placeholders and secrets or tokens are removed. Long tool results are shortened in the view; "Show all" loads them. Copy and Download always include everything. The request is kept in memory only, so after a restart it is empty until the next message.
- **Scope for this chat.** Switches for Memory, Shared memory, Files inline and Context index, and a Tool search selector. They change this chat only, from the next message; Reset returns to the Bot's settings.
- **Compaction.** It is automatic (Anthropic), so there is no "Compact now" button.

## Settings pages

In the order of the list on the left:

- General (language and timezone, power, run setup again, letting other apps start routines), Notifications (phone alerts, quiet hours, coding session alerts), Appearance (light, dark and themes), Chat, Browser (search engine, import, sign-ins, the Bots' browser), Voice, Keybindings and SnapShots (on a Mac).
- Agents: Models (plans, the main and background model, local models, and hosted models that take an API key), Safety (Stop all, what Bots can do, trusted sites, secrets) and Usage.
- Coding: Coding agents (which CLIs run, their accounts, outside agents), Sessions (how a new session starts, its permissions), Projects & Git, Diffs & terminal, and Archive.
- Connections: Connections (services, skills, MCP servers for Bots and coding sessions) and Serving (which server, phones and other computers).
- Backup & storage (backups, Library backup, Tabs Cloud, memory files, what to delete and when), Advanced (which service does each job, setup of Bot computers), Labs and About.
- Dev mode adds Agent tuning, Engines & plugins and Server & logs.

The search box above the list finds any setting by name, old names included.

## Remote server and Tailscale

By default Tabs runs its own server on this computer. To use a server on another computer, pair with it: Settings > Serving > Pair another computer (a join link or code from that computer, or `tabs pair` there), then Switch. Use an https Tailscale address over a network. Choose the local entry to go back.

Your own computers pair by themselves: turn on Settings > Serving > Let other computers use this server on each. Those on the same Tailscale account then pair both ways within about a minute, with no code, and each can run Bots, commands and coding sessions on the other. No question is asked, so this trusts every one of those computers: where Tabs is closed or not installed, any program could pass for Tabs and get full control. A notification names each computer that comes in. To stop it, turn off Pair my computers automatically on the same page. More in [Linking computers](linked-computers.md).

## Devices and the agent box

The computer that runs your server is the home device; all chats, memory and secrets live there and never leave it. Pair a phone from Settings > Serving > Paired devices > Add a phone, on the home computer: press Turn on access if it asks, then scan the QR code with the Tabs app on the phone. Codes work once and last 5 minutes, and the dialog says when the phone is paired. Enter a code instead shows an address and a six-digit code to type, for limited access. If phone access is open to the public internet, turn that off before pairing. A paired device gets its own token; Revoke removes it at any time. Dev mode still shows the network setup, including the shell command.

To let another computer you own run tools and coding sessions for this server (a Linux box, a second Mac), go to Settings > Serving, turn on Let other computers use this server, then press Add a computer. The dialog shows when the other computer has paired and connected. Run the command it shows on the other computer, for example `tabs-daemon join http://100.99.2.50:4000 12345678`. That computer needs Node 22 and a copy of the Tabs code with `pnpm install` done in it; run `./bin/tabs-daemon install-cli` there once to get the `tabs-daemon` command. The command pairs, starts that computer's daemon if it is not running (it offers to install it as a login service so it survives reboots), waits for it to connect and says if it worked or why not. The computer then shows as online in Settings > Serving > Paired devices. On that computer, `tabs-daemon list` shows each joined server and whether it is connected, `tabs-daemon status` asks each server too, and `tabs-daemon remove <server>` leaves one. To use this server from the Tabs app on that computer instead, copy the join link the same dialog shows (on a server with no app, `pnpm pair --owner` prints it). Open it there, or paste it in Settings > Serving > Pair another computer (that box also takes the command itself, or an address); Tabs pairs and offers to switch to this server.

The agent box is the device where Bots run their tools. By default it is the home device. Pick another online computer with Set as agent box, or override it for one Bot in the Bot editor (Dev mode > Agent box). If the chosen device is offline, Bots fall back to the home device and say so in the chat. Tool calls show which device they ran on.

## Keyboard shortcuts

Use Cmd on Mac, Ctrl elsewhere. The full list is in Settings > Keybindings.

- Cmd+K: open anything (a Bot, an old thread, file, canvas or local page), create things (type new), search, and run commands (type > first).
- Cmd+T or Cmd+N: new tab, a web address, a search, a Library file, a Bot screen or a coding session.
- Cmd+W: close the open tab (a file with unsaved changes asks first). It first closes an open menu, dialog, Quick Look or expanded viewer.
- Cmd+B or Cmd+\ : hide or show the sidebar. While it is hidden, a button beside the window controls brings it back and shows an amber dot when a Bot needs you.
- Cmd+, : Settings.
- Cmd+. : stop the current run.
- Option+Space: quick entry from any app (change it in Settings > Keybindings).
- Escape: end a `/talk` call while one is running.

## Resizing panels

Drag any divider to resize it: the sidebar, the Settings sidebar, the Bot details pane, the viewer panel beside the chat, and the Source/Preview split in the file editor. Focus a divider and use the arrow keys (Shift for bigger steps, Home and End for the smallest and largest), or double-click it to reset. Sizes are remembered and kept on screen when the window shrinks.

## Privacy and safety

- Data stays in a folder on the server's machine (`~/.boathouse` unless overridden). Prompts go to the model provider you use.
- Bots work in their own Linux computer. Your Mac is reached only through tools that need your approval.
- Secrets such as API keys are kept by the server and not shown to Bots.
- Web pages, files and tool results can be wrong or hostile; Bots are told to treat them as data. Reading untrusted content blocks writes to shared memory in that turn.
- You can always stop a Bot (`/stop`, Cmd+.) or halt all of them in Settings > Safety.

## Troubleshooting

- **A Bot says it lacks a tool**: connect the app in Settings > Connections and check the Bot's settings.
- **A skill is disabled "changed"**: open it in Settings > Connections, review the change, and accept it.
- **"Something went wrong"**: try again; turn on Dev mode to see the full error.
- **A Bot does nothing and waits**: check for an approval card (Ctrl+Shift+A, Cmd+Shift+A on a Mac).
- **Limit errors**: these come from your plan or provider. Settings > Usage > "Plan limits" shows when a plan resets. Tabs has no spending limits of its own.
- **Remote server unreachable**: check Settings > Serving and your private network.
- **Another computer does not connect**: go in this order. (1) Tailscale is on, on both, with the same account. (2) Tabs is open on the other computer: with it closed, that computer still shows in Tailscale but nothing answers. Which server that Tabs uses also matters: while it uses this computer's server, its own is not running, so its port 4000 refuses connections. That is normal, and it is connected if it shows as connected here. (3) Settings > Serving > Let other computers use this server is on there. (4) That computer is awake: a laptop asleep, or with its lid closed, drops the connection until it wakes. (5) On this computer, Settings > Serving lists it under Your other computers, with what is wrong and Pair. On a computer with the `tabs` command, `tabs status` and `tabs doctor` check its own server.
- **Update or restart Tabs**: quit it and open it again to restart. On Linux, an installed Tabs is updated from its checkout with `pnpm install-local`, which builds, tests, installs and opens it, and keeps the last version in `~/.local/opt/Tabs.prev`. Running turns stop while it restarts; waiting approval cards and chats stay. If it says it timed out waiting for Tabs to quit, nothing was changed: run it again.

## Context and tool search

Every prompt a Bot sends is made of the persona, the tool list, the Bot's memory and its files. Settings > Agent tuning (Dev mode) controls how much of each goes in.

- **Presets.** Lean (small, cheap prompts), Balanced (the default) and Generous (remembers more, costs more per turn). Changing any field makes the preset Custom.
- **Fields.** Own memory at wake and shared memory at wake (lines shown at the start of each turn), Files shown inline (token budget), Long tool output (results over this size are shortened; the Bot can read the rest), Clear old tool results at / Keep latest / Clear at least (Anthropic models only), Compaction (Anthropic only), Heartbeat memory (past exchanges a heartbeat check remembers) and Tool search.
- **Tool search.** With many tools, a Bot is sent the common tools plus one loader. On Claude that loader is `load_tools` (one namespace for the rest of the chat; its description lists every namespace, so loading one does not change the cached tool list). On OpenAI and Fireworks it is `tool_search` (a few tools by keyword). Tools loaded later, and tools the message already names, are appended after the cache breakpoint and stay for that conversation. Native keeps Anthropic's built-in search. Off sends every tool.
- **Prompt cache.** The product prompt, the persona and the always-sent tool list stay byte-for-byte the same from turn to turn. The clock and anything that changes mid-chat sit after the cache breakpoint. Anthropic gets a cache breakpoint on that prefix. OpenAI sends a stable `prompt_cache_key`. Fireworks caches a repeated prefix on its own.
- **Per Bot.** Open a Bot in Dev mode, Context tab, and turn on custom context. Only the fields that differ from Settings are saved; turn it off to follow Settings again.
- **Preview.** The page shows the estimated size of the prompt (system, tools, memory, files) as you change values. It does not include the conversation itself.
- **Limits.** The server rejects values outside each field's range, so the dropdowns only offer safe values.

## Context index

Settings > Agent tuning (Dev mode) has a **Context index** switch (also in a Bot's own Context tab). It is off by default.

- **What changes.** With it on, a Bot's files, canvases, documents, skills, past conversations and stored tool outputs are no longer pasted into the prompt. Instead the last block of the prompt is a table of contents: one line each, `[id] kind · title - summary · ~tokens · updated (date) · "open when: ..."`, at most about 2k tokens, sorted by kind and id with date-only timestamps so it stays the same from turn to turn and prompt caching keeps working. If there are too many items, the newest are listed and the rest are found with search.
- **What stays in the prompt.** Persona, plugin guidance, shared memory, the Bot's own memory and the crew list.
- **The rule.** The index is not the content. The Bot opens an item (file_read, canvas_read, document_read, conversation_read, skill, output_read) before answering from it. file_read, canvas_read and document_read also take a line range or a heading. `ctx_search {kind?, q}` searches inside everything in the index.
- **Summaries.** A cheap model writes the one-line summary and the "open when" hint after an item is written, and only again when its content changes. Until then, or when no model is available, the line shows the title and first line. Content that came from outside (the web, connected apps) and stored tool outputs are never summarized or quoted in the prompt; the Bot has to open them, which marks the turn as having read untrusted content.
- **Measuring it.** `pnpm --filter @tabs/server eval:ctxindex` plants facts in files, canvases and old chats and compares inline against the index on accuracy, false "I don't have that", tokens, cache reuse and extra tool calls, using a scripted fake model (this also runs in the tests). Set `TABS_EVAL_ANTHROPIC_KEY` to a key to also run it against a real Anthropic model; this costs money and is skipped otherwise. `TABS_EVAL_MODEL` picks the model.

## Plugins

Settings > Connections is where you connect services. What you connect (Google, MCP servers, Messages, the browser, coding apps, installed packages) is for every Bot, including ones you made earlier and new ones, and a later connection reaches them without a restart. To keep one Bot off a connection, open that Bot's settings, then More, and clear it under Apps this Bot can use. That choice stays, even if you remove the connection and add it again. Approvals are separate and do not change.

- **Turn a plugin off for the whole app.** Every plugin has a switch (Core is always on). Off means no Bot gets its tools, its guide text or its skills, and the per-Bot switches in Connections say "Off in Settings".
- **Three kinds of plugin.** Built in (shipped with Tabs, including connected accounts like Google), Packages (installed by you) and MCP servers (read-only here; manage them in Connections).
- **Plugin packages** hold text only: skills, addresses of remote MCP servers, and a short guide that is added to what a Bot is told. Nothing in a package runs on your computer. Scripts, programs and anything that is not a plain text file are refused, and the refusal names the file.
- **Install** from a link to a .zip (https only), from a folder or .zip on your computer, or from a catalog. You first see everything in full: the guide text, every skill's full text, each MCP server address, the file list and a SHA-256 fingerprint. Then you choose Install. An installed package starts off; you turn it on, then pick which Bots use it in Connections.
- **Pinned and reviewed.** The fingerprint is stored. If the files on disk change, the package goes to "Review changes" and stops reaching your Bots until you re-check it. "Check for updates" (only when you click it) fetches the package again and shows a diff: new or changed MCP addresses, new skills, a changed guide, and every changed file. Until you accept, the version you have keeps working.
- **MCP servers in a package** are not connected automatically. In Connections you press Connect, enter a token if the server wants one (you type it; packages never carry secrets), read the tool list and approve it. Tools default to Ask.
- **Catalog.** Optionally point Tabs at a GitHub repo that has a boathouse-catalog.json (owner/repo, optionally @branch and /path). Entries carry a hash, and a download that does not match is refused. Whoever can write to that repo controls what is offered, and every install still goes through review. Tabs never contacts the catalog or checks for updates in the background.
- **Remove** a package from its detail page (two clicks). That deletes its skills, its MCP servers (with any saved token) and its files, and turns it off for every Bot.

Typical questions: "Which plugins are installed?", "How do I turn off the Mac plugin everywhere?", "Is it safe to install a plugin from a link?" (it can only carry text, and you read all of it first), "Why does my plugin say Review changes?" (its files no longer match the fingerprint).

## Engines

An engine is one way of doing a job that several things could do. Each job is called a capability, and Tabs has one engine chosen for each: the Bot's computer, Browser, Memory, Web search, Owner's computer (your Mac's shell and files) and Secret storage. Later ones are Transcription (turning speech into text), Phone notifications, Approval confirmation (how you confirm a strong approval) and Meeting audio. The Bot's tools stay the same whichever engine is behind them; only where the work happens changes.

- **Where to pick them.** Settings > Advanced > Services. A few sit beside what they affect instead: transcription in Settings > Voice, the Bots' browser in Settings > Browser, secret providers in Settings > Safety, local models in Settings > Models, and, on a Mac, the place Bot computers run in Settings > Advanced. With Dev mode on, an app's page has an "Engine" line that says which one it is using and links to the right place. To give one Bot a different engine, open the Bot's settings and use Engines (Dev mode); each row says "Use default" or lets you pick one.
- **Auto.** Some engines depend on the device, such as running things on your Mac, confirming with Touch ID or recording meeting audio. For these, Auto means the most specific engine available for this computer or client. If there is none, the row says "Not available on this platform". Your Mac counts as available once its desktop app has been paired, even while it is closed, so a Bot's tools do not come and go as the app opens and closes; a command sent while the Mac is offline fails with a message saying so.
- **What happens when you switch.** It takes effect at the Bot's next turn. Nothing is copied. For memory, the memories you already have stay with the old engine and come back if you switch back; to move them, use Export and Import in Settings > Backup & storage > Memory files. For secret storage, enter your keys again after switching.
- **If an engine is not ready.** Tabs never quietly falls back to another one. The app that uses it says what is wrong (for example "Brave Search needs a key"), and its tools disappear from the Bot until you fix it or choose another engine. A Bot with its own override that has stopped working tells you in the chat when it tries to use it.
- **Today's engines.**
  - Bot's computer: Docker (this computer).
  - Browser: Chromium in the Bot's computer.
  - Memory: OptMem.
  - Web search: "Model's own search, Brave fallback" (the default: the model's built-in search where there is one, otherwise Brave when a key is set) and "Brave Search" (always Brave).
  - Owner's computer: zsh on macOS.
  - Secret storage: a file on this computer.

Typical questions: "Can I use a different search engine?" (yes, pick Brave Search under Engines; it needs a Brave key), "Where are my memories after I switch engines?" (still with the old engine, and they return if you switch back; Export and Import in Settings > Backup & storage > Memory files moves them), "Why did the web tools vanish?" (the chosen search engine is not ready; the Web app's Engine line says why), "Why does it say Not available on this platform?" (no engine for that capability works on this computer or client).

Also: "Why can't my Bot run commands on my computer?" (the Your computer app shows "no computer of that kind is paired" until you open the Tabs desktop app on your Mac once; after that its tools stay, and if the Mac is closed a command fails saying it is offline).

## Vault

Vault keeps secrets (API keys, passwords, cards) that a Bot can use without ever seeing them.

- Open Settings > Safety > Secrets. Add a secret: a name, a kind, the value, which tools may use it (for example `vault_http` or `box_shell`) and which sites it may be sent to. Turn Vault on for each Bot under "Used by".
- **Import logins…** (same place) adds logins from a password manager's CSV export: Chrome, 1Password, Bitwarden, LastPass or iCloud Keychain (others work when the file has URL and password columns). You first see how many are new, with every site and username, never a password, and tick what to save. Logins already saved are skipped, and one whose password differs is named and left as it is. Not ticked at first: a password that is short or made of plain words (it would hide that text in your chats), one that holds a code such as `&amp;` (LastPass can write `&`, `<` and `>` that way, so it may be wrong) and an account the file has with two passwords. Notes, one-time codes, archived entries and entries without a website are not imported. Each login may be typed only into its own sites and asks you each time; the approval says which account (`s•••k@example.com`, with more letters when two of your accounts would look the same). Delete the CSV afterwards: it holds your passwords as plain text.
- The Bot writes `{{vault:name}}` where the secret goes, in a `vault_http` header or body or in a `box_shell` command. The server swaps in the real value at the last moment. The value never appears in the chat, the transcript, logs or tool results.
- By default each use asks you first. "Use without asking" skips the prompt (never for cards, and never when the Bot just read untrusted content).
- Touch ID: revealing a secret, any card, and any secret marked "Require Touch ID" needs Touch ID on your Mac. There is no "Always allow" for these, and a remote client cannot approve them. Off a Mac, a confirm dialog stands in.
- The Bot can ask to save a secret with `vault_request`: you type the value into a masked card and the Bot never sees it.
- The Bot can list what exists (`vault_list`: names, hints and notes, never values) but cannot read any value.
- Sites are hostnames like `api.github.com` or `*.example.com` (no `https://`, paths or ports). Scrubbing also covers URL-encoded, base64 and JSON-escaped copies of the value. A login's username and website are ordinary text, so they are only scrubbed from the call that used them. The shortest value that is scrubbed is 3 characters long, a card's security code. These are not scrubbed, because that would blank out ordinary text: a value of one or two characters (`a`, `{}`), a word for no value (`null`, `undefined`, `none`, `n/a`, `true`, `false`), and a value made only of signs that has fewer than 4 characters or fewer than 3 different signs (`===`, `********`), or has 4 or 5 characters and holds a bracket, a quote, `;`, `,`, `.` or `=` (`({})`). So a password such as `!@#$%` is scrubbed, but `!!!!!!` is not. A value of 3 to 5 characters with a letter or digit in it is scrubbed only where no other letter, digit or `_` touches it, so `482` stays in `4820`. A value made only of signs is scrubbed everywhere, also inside a longer row of signs: with `!@#$%` saved, the text `!@#$%^&*()` changes too.
- Limits: 200 secrets, 4 KB each. Values are encrypted on disk with the same key file as Google tokens, so back up `secrets.key` with your data folder.

## Code mode

Code mode lets a Bot write a short TypeScript program that calls its tools, instead of making many separate tool calls. Its per-Bot switch is in the Bot's settings; it runs on your Mac or in the Bot's computer.

- **What it is for.** Jobs with three or more dependent steps, doing the same thing for many items at once, or filtering a big result so only the answer comes back. A single tool call is still made directly.
- **How it runs.** The program runs in Deno inside the Bot's own computer with no permissions at all: no internet, no files, no environment variables, no imports. The only thing it can do is call the Bot's tools as `tools.name({...})`, plus `tools.list()` and `tools.search("words")` to find them. Deno is downloaded once into the Bot's computer, a pinned version whose SHA-256 is checked.
- **Safety is unchanged.** Every tool call made by the program goes through the same approvals, activity log, secret handling (`{{vault:name}}` is filled in for the tool only, and results are scrubbed) and untrusted-content rules as if the Bot had made the call itself. Each call shows as its own card, and you can still be asked to approve it. Tools that send or publish (outbound) cannot be called from code; the Bot calls them directly.
- **Limits.** 60 seconds of run time (time spent waiting for your approval does not count), 50 tool calls and 100 KB of output per run. The result is whatever the program prints plus the value it returns.

Typical questions: "Why did the Bot run code instead of calling tools?" (the job had many steps), "Can code mode reach the internet?" (no; only through tools you approve), "Why can't it send an email from code?" (sending is outbound, so it is always a direct, visible call).

## Cards (widgets)

When your Bot shows you something you can act on, such as an email, an event, a task list or a question, it appears as a small card in the chat instead of plain text. Tap a button on the card and it happens, with no typing.

- **Email cards** (Google Workspace): Reply, Archive and Open. Reply asks what to say, then makes a draft card. The draft card is a small mail composer: choose who it is From (the color dot shows the account), type recipients as chips in To, and reveal Cc and Bcc with the "Cc" and "Bcc" links (type an address and press Enter, comma, semicolon or space; paste a list, even "Name <a@b.co>" forms; a bad address turns red and blocks Send until you fix it). Format the message with the Bold, Italic, Link and List buttons or Cmd+B, Cmd+I and Cmd+K (it is sent as formatted mail and plain text); the Preview button shows how it will look (read-only, links show their real address when you hover them). Email text is only ever shown as text: no remote images load and nothing from an email runs. For a reply, the quoted thread is tucked under "... show quoted" and the original attachments are listed as not included (they are not re-sent). Edits save by themselves a moment after you stop typing ("Saving..." then "Saved"); Save draft saves now, Cmd+Enter sends, and Esc folds the composer into a one-line summary. Send needs a second tap ("Send?"), then the email waits in the outgoing queue; Discard also needs a second tap.
- **Outgoing queue**: a held email shows as a message with a countdown and three buttons: **Send now** (skip the wait), **Undo** (cancel it) and **Edit** (pull it back: the send is cancelled, the card says "Pulled back for editing", and a new draft card opens with everything filled in). Once sent, Tabs reads the message back from Gmail's Sent mail and checks it against what you approved: "Sent ✓" means it matches, "Sent, but Gmail shows a difference" lists what differs (open "What differs"), and "Sent (could not be verified)" means Gmail could not be read; older entries just say "Sent". It also has an "Open in Gmail" link. If you press Send now, Undo or Edit a moment too late, a calm note says so and the buttons go away; if sending fails the reason is shown. The hold length is set per account in Settings > Connections > Google Workspace: Off, 10 s, 30 s or 90 s (with Off the email goes at once, right after you approve it).
- **Approving an email**: when a Bot wants to send or draft an email, the approval card shows the same composer instead of raw details. Read it, change anything (From, recipients, subject, text), then press **Approve with changes** (or Approve if you changed nothing). From can be any account you have connected, not only the ones the Bot may use. If you changed something, the Bot is told exactly what you changed. If your edit is not valid, the card shows why and stays waiting. A request you edited cannot be turned into Always allow.
- **Event cards**: the time, place and who is coming. If you were invited, Yes, Maybe and No answer the invitation (each needs a second tap, because it emails the organizer). Open shows it in Google Calendar.
- **Agenda cards** (calendar): a small time grid for the day, with all-day events in a strip on top, overlapping events side by side, free time shaded green, a red "now" line today, and each event in its calendar's colour. It shows working hours (8:00-19:00, wider if your events need it); "Show 24 h" opens the whole day. Day / Week switches the view; when the Bot looks at several days you get a seven-column week. Tab to an event to hear its time and calendar; Enter opens it in Google Calendar. Times follow your time zone (Settings > General).
- **Creating or changing an event**: the approval card names the Google account (small color chip) and shows the same grid with the proposed event dashed and marked "New" among your real events. Overlaps turn red and are named ("Overlaps Standup 10:00-10:30"). Before you approve you can edit the title, start and end (time pickers, a Length select, or drag the block to move it and its bottom edge to resize, in 15 minute steps; with the keyboard use the arrow keys, Shift+arrows to resize), the location, the attendees (chips; invitations go out by email), the calendar (a select) and a Google Meet link. The button then says "Approve with changes", the Bot is told what you changed, and what runs is your version. The event card afterwards shows that day with the new event highlighted. Existing events cannot move to another calendar here. Edits are checked by the server; a bad time or a calendar that is not yours is refused and the card stays waiting. (Dev mode also shows the exact request the Bot sent, under the preview.)
- **Task cards**: your tasks at a glance. Tick a task to complete it; tick it again to re-open it.
- **Which account**: every Google card shows a small chip with the account's color and its label or email, so you can see whose mail or calendar it is. Buttons on a card always act in that account.
- **Questions from the Bot**: the Bot can ask you to pick an option or confirm. Your tap is sent back to it as your next message ("Answered ..."), and the Bot carries on.

Good to know:

- A tap is you acting directly, so it does not ask again for approval. It still follows your settings: if a tool is set to Block in Connections, its button is hidden or refused.
- A card never shows more than it needs (no full email bodies) and never opens links other than Google's own pages.
- Cards older than a day say "as of" with the time they were made, because they do not refresh on their own.
- Other places that only show text (for example iMessage or Telegram, when they are connected) show a plain-text version of each card instead.
- If an app is turned off or disconnected, its old cards say so and their buttons stop working.

## Generated apps

The Bot can draw a small interactive screen in the chat: a form, calculator, table, chart or dashboard. Inputs work right away and keep working offline once drawn. It is always on, as part of Core (Generative UI section).

- **Versus cards and canvases**: cards are fixed shapes a plugin author wrote (like the email card). Canvases are free HTML with script, heavier, for games and custom code. A generated app is in between: the Bot describes the screen in a short text spec, and Tabs draws it with its own safe parts.
- **Two ways it talks to the Bot**: live local state (typing in a field updates a total or a chart on the spot, nothing is sent) and the one button action. The button sends your choices to the Bot as a message that says it comes from that app (the app's text is never passed off as your own words), which starts a normal turn. A screen can never call a tool or send anything by itself.
- **What it cannot do**: no network, no script, no arbitrary HTML. A link opens in your browser only when you click it, only if it is https to a public site, and always shows the site's full address (a look-alike address shows in its `xn--` form). On a screen built from untrusted content, clicking a link first asks "Open <site>?". Images come only from the Bot's files.
- **Streaming**: the screen draws as the Bot writes it.
- **Charts**: point at one, or use the arrow keys, Home and End, to read its values. Legend names show one series alone while pointed at and hide it when clicked. Number tiles can show the change from an earlier value, and charts and tables can name their source.
- **In the Library**: every screen drawn in a chat is listed there and opens again from there. Deleting one also deletes what you typed in it, for good.
- **Versions**: it opens in the side panel with History and Restore, like a canvas. Restore brings back that version's data along with its screen. In Dev mode it also shows View source (the spec text) and the list of warnings.
- **Untrusted content**: a screen built from email or web content is marked. A message you send from it starts a cautious (tainted) turn, like any other turn that read untrusted content.
- **Limits**: 64 KB of spec, 256 KB of data, 500 table rows.
- **What you typed**: saved per screen. If the Bot changes the screen and an input is gone, that input resets; the rest keep your values.
- **What the Bot can do**: `ui_render {title, spec, data?}`, `ui_edit {id, baseVersion, ops}`, `ui_read {id}`, `ui_list`, `ui_set_data {id, data}` (refresh a dashboard without redrawing) `ui_components` (the parts and functions reference) `html_render {title, html}` (canvas plugin: publishes a self-contained HTML page above the reply as a sandboxed canvas; pictures from the Bot's files are embedded, 25 MiB for the whole page; the card has zoom and full screen, and the Canvas setting "Page width in chat" sets its width) and `html_preview {html, width?, theme?}` (renders an HTML page headlessly and returns a PNG, its height and console errors, to check a page before publishing it). Every Bot has these from the start and is told to answer in plain text unless a picture or control helps. A button that sends an answer back works once; the widget then says what was answered. Bot-made pages and canvases reach no network at all.

## Triggers, watches and phone notifications

Routines can wake on more than a clock, and a Bot only speaks up when it matters.

**What wakes a routine (its trigger)**
- Schedule: a repeating time, such as weekdays at 9:00. At most every 15 minutes.
- Once: a single time ("remind me at 3pm to call the bank"). After it runs, the routine shows Done.
- Webhook: a secret web address. Anything that can send a web request (Zapier, a Shortcut, a script) can wake the Bot by calling it.
- App event: something an app reports, such as a new email in Gmail (needs Google Workspace connected and enabled for the Bot). You can limit it to one label and, with several Google accounts, to one account ("Account": All accounts by default). Gmail is checked about once a minute, and only while a routine is waiting for it.

**Watch**: turn on "Keep watching until done" (or ask the Bot: "tell me when my package arrives"). The routine keeps running on its trigger until the Bot says the thing has happened, then it stops itself. A watch also stops after 30 days or 200 runs, so a forgotten one cannot run forever.

**What the Bot does on its own**
- A long job, a routine, or a wait it starts is registered with the job supervisor, with an end condition and a check interval. You hear when it finishes or stalls. The watch pauses or deletes itself when that job is done.
- "Every morning", "let me know when", "keep an eye on", and "remind me" become a routine immediately. If the ask is fuzzy, the Bot offers one and waits for a yes.
- If the Bot says it will check back, or act once something lands, that promise becomes a follow-up: scheduled at once in Act on its own, a card you accept first in Ask first and Auto.
- Check-ins only arrive for a real change, a decision, or a blocker.
- After it finishes something you are likely to ask for again, it offers one next step and waits for a yes.
- The **Daily brief** is a routine pre-loaded on your main Bot (08:00 by default). It lists today's calendar, upcoming deadlines, email that needs you, what's waiting on you in the app, and reminders, and leaves out any section with nothing in it. It is an ordinary routine: run it now, pause it, delete it, or ask the Bot to change its time or instructions. It is created once; deleting or pausing it is never undone.

**Reminders**: "remind me to X at T" makes a plain reminder. The Bot writes the reminder text when it creates the routine, and at the time it just sends that text as a normal message (small "Reminder" tag and time) and the same text to your phone, titled with the Bot's name. No model run happens, and quiet hours never delay it. Older routines that only remind are converted automatically.

**Quiet by default**: a triggered run happens in the background and adds nothing to your chat unless the Bot decides you should know. When it does, you get one normal message from the Bot, tagged with the routine's name (for example "Morning inbox check"), and, if the Bot asks for it, a push on your phone titled with the routine's name. No "Routine", "Held" or "Watch finished" labels in the simple chat: with Dev mode on, they show as one small row above the message. The routine's row in the Bot's Details tab shows the trigger, the next run (or "On event" / "Done"), and the last result: "Reported: ...", "Nothing to report", or an error. Five errors in a row pause the routine, and a "Run now" that works switches it back on. No internet, or a model that is signed out or not set up, never pauses one.

**When a run does not start**: you get one card in the Bot's chat that says why, with a "Run now" button, and one push. That covers coding tasks (the project is gone, the coding tool needs a sign-in, the session was discarded, memory is low) and crew routines too. The same card counts repeats, and it goes when a run works. While errors keep a routine paused, a card says so, until you resume it.

**Where to manage them**: Routines page, or a Bot's Details tab. Each routine can Run now, Pause or Resume, and be deleted. "Add routine" lets you make one yourself; asking the Bot in chat works too, and shows an approval card first.

**Webhooks**
1. Turn on "Let other apps start routines" in Settings > General. It is off by default because it is the one way in from outside.
2. Create a webhook routine. In its row, Reveal shows the secret address and Copy copies it. Regenerate swaps in a new secret and kills the old address.
3. Send a POST to that address. You get a quick "accepted" answer and the Bot runs in the background. A wrong address or secret always answers "not found".
4. Your server has to be reachable from the internet for outside senders (a Remote server, reverse proxy or tunnel). Tabs does not set that up. Anyone with the address can wake the Bot, and web proxy logs may show it, so regenerate it if it leaks.

What a webhook sends is treated as untrusted data, never as instructions. A webhook-run Bot cannot send email, spend money or push to your phone unattended without your approval.

**Phone notifications (Settings > Notifications > Phone alerts)**
1. Install the free ntfy app (App Store or Google Play). No account.
2. Generate a private topic and subscribe to it in ntfy. The topic is shown once, then only masked. You can use your own topic or a self-hosted server instead.
3. Press Send test.

Bots send short headlines only ("Mom emailed"): ntfy topics are not private channels and messages are not end-to-end encrypted. At most 20 pushes an hour per Bot. If the push fails, the report still lands in your chat.

**Limits worth knowing**: one run at a time per routine (events that arrive meanwhile are dropped, not queued); at most 30 runs an hour per routine; webhooks accept up to 64 KB; the Bot sees at most 8 KB of an incoming payload.

## Welcome tour

On a new install Tabs opens a setup page. The one thing it asks for is an agent: sign in to a Claude or ChatGPT plan, or set up a coding agent (or start without one). Look, browser import, apps, phone, sync and your first Bot are optional. Run it again from Settings > General > Get started ("Run setup again").

## The Bot's computer and delivering files

Each Bot has its own Linux computer (a Docker container). Files it makes there are invisible to you until it hands them over.

- **deliver**: the Bot calls `deliver` with paths from its computer. Text files (md, txt, csv, json, up to 1 MB) become versioned Bot files; PDF, DOCX, XLSX and images keep their original so the usual viewers work; anything else (zip, pptx, html, svg, ...) is kept as a file with no preview. Folders and many files can be packed into one zip. Delivering the same name again replaces the file (a new version for text).
- **The Delivered card**: appears in the chat and lists each file with its name, size and type. **Open** shows it in the side panel viewer, **Save as…** opens the Mac save dialog, **Reveal** shows it in Finder (the first time, Tabs puts a copy under its own Delivered folder; after Save as, it reveals your saved copy). The app never lets a page choose a path: you pick it in the dialog.
- **Limits and safety**: only files under the Bot's home (/home/box) and /tmp can be delivered; symlinks (and files behind one) are refused. A file can be any size while 500 MB of the disk stays free; one over 100 MB is put in the Bot's `~/files` by its computer and is not packed into a zip (a zip holds up to 500 MB). A file delivered in a turn that read untrusted content (web, email) keeps that source, so reading it later taints the turn like any other sourced file.
- **New-files card**: when a turn ends and the Bot made documents or media (pdf, docx, xlsx, csv, md, png, jpg, svg, html, zip, pptx) but did not deliver them, a quiet card offers them: **Deliver all**, **Pick…** or **Dismiss**. Other new files (scripts, data) are offered only when the Bot's closing message sounds like a hand-over. Dotfiles, caches, node_modules and .git are ignored. It is one `find` run in the computer after the turn; there is no background watcher.
- **Where they live**: delivered files are Bot files (the Files list shows a Delivered badge and date) and appear in the Library as Made by the Bot. A file the Bot already saved under `/home/box/files` is in the Bot's folder, so delivering it just marks it delivered where it is; nothing is copied or stored twice (PDF, DOCX, XLSX and images also keep a copy for the viewers). Anything from elsewhere in the computer is copied into the folder as before. Each Bot's computer is on the Computer tab of its settings.
- Code mode (when installed) can call `deliver` like any other tool.
- **PowerPoint decks**: every Bot can make and edit .pptx decks (part of Core's Generative UI section; decks are no longer a separate plugin) with the deck tools (deck_build, deck_check, deck_render, deck_view; the pptx, pptx-edit and pptx-research-talk skills), in a private no-network sandbox, no computer needed. Every slide is rendered to an image and a checker lints the layout (overflow, overlap, small or low-contrast text, stretched pictures, empty placeholders); the Bot looks at the renders and fixes problems before delivering. The finished deck is delivered as a plain file (no preview), so open it in PowerPoint or Keynote.
- **Python on your files**: every Bot has `python_run`, which runs a Python script in the same private no-network sandbox, no computer needed. It can read the Bot's files and attachments (pass them as `inputs`; they appear in the hidden `.in/` folder), has Pillow, numpy, pandas, matplotlib, pypdf, reportlab, openpyxl, python-docx and the standard library (zip, tar, csv), and cannot install packages or start other programs (a script runs as one process: no subprocess, multiprocessing or shared memory). Whatever it writes lands in the Bot's files under `runs/<job>/`, and the same job name keeps working in the same folder. It needs Python 3.10 or newer on the Mac for the data and plotting libraries; on 3.9 the Office libraries still work.
- **Word and Excel files**: a Bot with a computer can make .docx and .xlsx files (the docx and xlsx skills, off until the owner adds them to a Bot): python-docx or openpyxl builds the file, LibreOffice renders it, the Bot looks at the pages and fixes problems, then delivers it. The computer image must include the Word and Excel tools; rebuild it (`pnpm box:build` or in the app) if it was built before this existed.
- **Undo for file writes on the owner's computer**: host_write_file saves the old version first (up to 50 MB a file; 200 files, 500 MB, 7 days kept). The result carries an Undo id; host_undo_write restores it, but only if nobody changed the file since.

## Files and viewers

You can attach or upload more than images. Tabs reads the file for the Bot and shows you the original.

- **What goes in**: PDF, DOCX, XLSX or XLS, CSV, images (PNG, JPEG, GIF, WEBP), audio (MP3, M4A, WAV, OGG, FLAC, AAC) and text (MD, TXT, JSON). Older Office files (.doc, .ppt, .pptx), Pages and Numbers are not supported; you get a message naming what is.
- **In the composer**: paste, drop, or use the "+" button. Each file becomes a chip with its name, size and upload progress; Send waits until every chip is done. Remove a chip with its x. There is no limit on how many files or how big; a wrong type shows a clear message under the chips, and a nearly full disk is the only thing that stops an upload.
- **On a Bot's Files**: the Upload button or a drop on the Files section. These files are always available to the Bot: it can search, read and quote them, and the small ones are in its context. PDF, DOCX, XLSX and image files are read-only (rename, delete and Download only); text files keep Edit and History.
- **Size**: files are streamed to disk whole, whatever their size. Text is read from the first 20 sheets, 50,000 rows and 100 columns of a spreadsheet; a file over 100 MB is stored but only read when the Bot opens it, and a very slow or password-protected one is kept with a note.
- **What the Bot sees**: a Claude model reads an attached PDF natively for that turn (up to 100 pages: layout and figures included). Every other model, and every later turn, gets the extracted text. Scanned PDFs have no text layer and are not read by OCR; Claude still sees the pages, other models get "no extractable text". Spreadsheets reach the Bot as a table of the first 200 rows per sheet (values only, no formulas or charts). A message carries at most about 200,000 characters of file text; what does not fit is listed, and the Bot opens it with the attachment_read tool (line, page or row ranges, or a search inside the file).
- **Recordings**: an audio file attached to a chat is turned into text on the computer Tabs runs on, with the same speech model as dictation (Settings > Voice). The audio is not sent anywhere; the words go to the Bot's model when it reads them. It starts when you attach the file and does not hold up sending. The Bot reads the transcript when it needs it, and a long recording gives it the part that is done so far. Open the file to play it and see the transcript, how far it has got, or why there is none (no speech model yet, a damaged file) with a button to fix it or try again. A finished transcript is kept, and names the speech model that made it. After you pick another one (a multilingual one for a recording that is not in English), open the file and press Transcribe again; you and the Bot keep the old text until the new one is done. Attaching the file again does not start it over. Only the first 3 hours are transcribed. M4A and AAC files, and some OGG ones, need ffmpeg installed on that computer. Reading a transcript counts as untrusted content (anyone may be speaking in it), so sending anything afterwards asks you first.
- **Open it**: click a chip in the chat, or a file in Files, to open it beside the chat. The PDF viewer has page controls, zoom (Fit width, 100%, 150%) and Find. The spreadsheet viewer has sheet tabs, a sticky header and row numbers, and stays smooth on 50,000 rows. Images fit the pane; click for 100%. Every viewer has Download. A composer attachment has "Add to Files" to keep it with the Bot.
- **Math and diagrams in replies**: LaTeX math between dollar signs, `\( \)` or `\[ \]` is typeset; a price like "$5 and $6" stays plain text. A mermaid code block turns into a diagram once it is complete, with a Source toggle, Copy and Open larger; a broken diagram shows its source and a one-line error.
- **Privacy**: nothing in a file runs. PDFs are drawn to a canvas, sheets are plain text, diagrams are images. Files go only to the model provider you chose for the turn. The audit log records an upload's name, type, size and a fingerprint, never its contents.

## Live view (the Bot's screen)

The Bot's computer can have a screen. The Computer tab shows it live, and the Bot can look at it and click, type and scroll with the `computer` tool.

- **One-time setup**: the screen needs a display image. Until it is ready the Screen card says why. A Bot whose computer is on an older display image is rebuilt on its own once idle (files kept). Reset in the Computer tab clears installed programs and saved site logins. Files in the Files list stay.
- **Watching**: the Screen card is live and view-only. Opening the tab never wakes a sleeping computer: it says "Asleep. Click to wake". A viewer left open does not keep the computer awake; it stops after 15 idle minutes like before.
- **Take control**: the switch asks once per session, then your mouse and keyboard drive the screen and the Bot is told to stop and wait. View-only is enforced by the server, not just the app. Control ends when you switch it off, change Bots, close the tab, or after 10 minutes without input; the Bot waits 10 more seconds, then must take a fresh screenshot before acting.
- **Approvals**: anything the Bot does to the screen (click, type, key, scroll, drag) is under "Operate the Bot's screen", which asks first. Looking (screenshot, wait, cursor, pointer move) never asks. The card shows a current screenshot with a red marker where a click will land. If the picture cannot load, the card says "Couldn't load the picture." Until it arrives, the card says it is loading. After the Bot has looked at a web page, its next screen actions always ask, even under Always allow (a page could be trying to steer it). A secret typed into an approval stays in the field if Save fails, with "Couldn't save that. Try again."
- **Privacy**: no port is published; the screen reaches the app only through the server and your owner token (carried in the websocket subprotocol, never in a URL). Typed text and key presses are not written to the audit log, only their length. The chat keeps a small thumbnail of what the Bot saw; the model keeps only its latest two screenshots. In Dev mode, the audit log shows `computer_action`, `display_control` and `display_view` rows.
- **Limits**: 1280x800 only, Claude models only (other models keep the shell tools), at most 60 screen actions per turn, 2 viewers per Bot, no audio or clipboard, no file windows in its browser (attaching a file, Save page as, Save as PDF; a page's own downloads work, but a PDF filled in there cannot be saved with the changes).

### The box browser (for plugin authors)

Chromium runs inside the Bot's computer (`box-browser`, profile on the Bot's volume in `/home/box/.chrome-profile`). Other plugins reach it only through `plugins/computer/browser.ts`: `browserFor(ctx, agentId)` returns `{ ensure, cdp, onStart, view }`. `ensure(agentId)` starts the screen and Chromium and returns `'ready'` or `'unavailable'` (no display image); `cdp(agentId)` returns a client with `send(method, params)` and `close()`, or null when Chromium is not running; `onStart(agentId, cb)` fires when `ensure` newly starts it and returns an unsubscribe. `browserFor` is `ctx.slots.get('browser', { agent })`; the sandbox is reached through `plugins/computer/sandbox.ts`, a thin adapter over the `sandbox` slot (the Docker provider gives its sandbox the `display` and `pipe`).

## Chrome logins (import from your Mac's Chrome)

A Bot's computer has its own browser, and it is signed in to nothing. In Dev mode, the Bot's Computer tab has **Import from Chrome…**, which copies the logins of sites you choose from Chrome on your Mac into that Bot's browser only.

- **Pick, then review.** Choose the Chrome profile (a select, shown when there is more than one), then add sites from a searchable list of the sites Chrome has cookies for. Review shows exactly what will be copied: each site, how many cookies, and (in Dev mode) the cookie hosts. Nothing is copied until you press Import on that step.
- **The macOS prompt.** The dialog explains it first: macOS asks to let Tabs read "Chrome Safe Storage", which is Chrome's key for unlocking its cookies. Click Allow. Tabs uses the key once, only for the sites you chose, and does not keep it. Every import and every Re-import asks again.
- **Cookies only.** No passwords, history, autofill or other data. Cookies are decrypted on your Mac by the Tabs desktop app's helper, sent over the existing connection to the server, put straight into the Bot's browser profile (`/home/box/.chrome-profile` in its computer) and dropped. They are never shown, logged, audited, stored in the database or sent to the AI model. The audit log (`chrome_import`) records site names and counts only. The helper reads a temporary copy of Chrome's cookie file and deletes it right away; it never opens your real profile for writing.
- **Per Bot.** Imported logins live in that Bot's browser only. Revoke removes one site's cookies (and any cookies the Bot's browsing added on it); **Forget imported sessions** removes all of that Bot's. If the Bot's computer is asleep, removal waits and finishes when its browser next starts ("Will be removed when the Bot's computer starts"). Resetting the Bot's computer wipes its browser profile, so the logins go with it; the list then says "Not in the Bot's browser any more" and Re-import puts them back. Deleting the Bot removes its computer and the list.
- **Re-import** replaces a site's cookies (a stale one is overwritten, one Chrome no longer has is removed).
- **The Bot acts as you.** The Bot sees only the site names ("You are signed in as the owner on: github.com"), never a cookie. Pages it opens are untrusted content as usual. While a Bot has imported logins, everything it does on its screen and every shell command it runs asks you first: the first import switches that Bot's "Operate the Bot's screen" and shell approvals to Ask if they were on Always allow or Auto-review (you can turn either back off per Bot). The browser runs as a separate user in the Bot's computer, so the Bot's shell, files and deliveries cannot read the saved logins or reach the browser's DevTools; the Bot can still use the sites through its screen, which is why you should only choose sites you would let it use. This needs the current screen image; a computer on the older image is replaced (its files kept) once it is idle. In the new image the Bot's commands run as an unprivileged user without sudo, so `apt install` no longer works there.
- **Platforms.** macOS and Chrome only for now; other computers show "Not available yet". Firefox, Safari, Edge, Brave and Arc are not supported. It needs the Tabs desktop app running on the Mac and the Bot's screen.
- **For plugin authors.** The `chromeimport` plugin has no tools (the Bot cannot start or read an import). The Mac side is the `browser-logins` slot (agent side, macOS only; provider `chrome-macos`); the Bot's browser is reached through `browserFor` (see The box browser). Daemon: `packages/daemon/src/chrome.ts` is the only code that touches Chrome's cookie database and the Keychain.

## The mark in motion

The Tabs mark has a few signature moves, all plain SVG with CSS transform and opacity (no extra libraries):

- **Launch.** While the app connects to its server, the mark rows in (catch, drive, finish, recovery, about 1.2 seconds) and settles. If connecting takes longer it fades and rows in again, gently. When the app is ready the splash cross-fades into it.
- **Hover.** In the rail the mark is still; hover it and it takes one small dip.
- **On water.** Empty states (no Bots, a new chat with Tabs, an empty Library) and the welcome tour show the mark gliding on slow water with a lazy ripple.
- **Status.** Thinking, working and waiting keep their own moves.

With "reduce motion" turned on in your system, every one of these is a still frame.

## Crews

A crew is a group-chat room: you and several Bots in one chat, with a shared brief and shared files. A crew is only a room. Its members keep their own rail entries, 1:1 chats, threads and settings, exactly as before.

- **Make one**: click the plus tile "New crew" and give it a name, or drag a Bot onto another Bot, or right-click a Bot, Crews, New crew. Dragging a Bot onto a crew (or right-click, Crews) adds it to the crew; it stays on the rail. A crew never creates a Bot.
- **The room**: it looks like a Bot chat. The header shows the crew name, the member faces and "N Bots"; click it for the crew's settings (name, color, brief, files, members, Delete crew). Each Bot message carries that Bot's face and name. There is no thread picker, mode switch or options row.
- **Who speaks**: when anything is posted, every Bot gets a turn, one after another, and either replies or stays quiet. A Bot speaks if it is @mentioned, the question is in its area or it has something new; it stays quiet if the point is covered, it is not its job or it would only agree. An @mention always gets a reply, and `@everyone` makes every Bot answer. Bots can @mention each other, and can build on or push back on each other.
- **It stops on its own**: each Bot sends at most 3 messages per message of yours, 8 Bot messages in all, and when a round passes with nobody having anything new the room goes quiet. Say "stop", "everyone stop" or "quiet" and everything halts at once; the Stop button does the same.
- **What Bots know**: each Bot brings its own memory from your 1:1 chats. Tell a Bot to keep something out of the room and it does. A Bot that needs to tell you something privately sends it to its own chat with you.
- **Right-click a crew**: Rename, Color, Crew settings, Ungroup, Delete crew. Delete asks twice and says how many crew files go with it. Ungroup keeps the crew files: they move to the main Bot, and a toast says so.
- **A Bot can be in several crews.**
- **Safety**: only your own message carries your authority. A crewmate's message is labelled with that Bot's name and is a colleague's request; anything a Bot read from the web or email taints the rest of the room's turns, and approvals still come to you.
- **Shared brief**: in Crew settings, the instructions (up to 8,000 characters) are added to the context of every member, in the room and in its own chat with you, as their own block.
- **Shared files**: files in Crew settings are visible to every member. Bots read and edit them like their own, and can create one with file_create scope "crew". Taking a Bot out of the crew removes them from its context; nothing is copied.
- **Brakes**: the message counts above and 5 minutes. When Bots or routines (not you) start the talk, one crew runs at most 30 chats an hour and all crews together 60. There is no cost cap. A new message from you, or Stop, halts everything in flight. When a brake trips the room says "Crew paused. Say continue to keep going.", or for the hourly count "Crew paused: Bots started too many crew chats in the last hour. Say continue to keep going."
- **Old group chats and sections**: they became crews with the same members, brief, files and conversation.

## @mentions

- **Tag from the composer**: type `@` in any chat and pick from the list of Bots and crews (it filters as you type; inside a crew thread `@everyone` is there too). The tag is stored as a chip and shows highlighted in the message.
- **In a crew room**: a tagged Bot goes first and must reply, in the order you tagged them. `@everyone` makes every member reply. A Bot can tag a crewmate in its own message with `@Name` to pull it in (inside the caps).
- **In a one-to-one chat with a Bot**: `@Budget` invites Budget to chime in once. It reads the recent messages, replies right there with its own face, and does not stay; your Bot sees what it said on its next turn. A Bot can invite a colleague the same way, but only one invite per message of yours.

## Bots working together

- **ask_bot**: a Bot asks another Bot a question and waits. The other Bot answers privately with its own persona, memory and tools, and cannot ask further Bots. In the chat it is a collapsible "Asked Budget" card that shows Budget's live status, the question, the answer, Budget's tool calls, and a read-only view of the private session. `task` with an agent is the old name and still works.
- **message_bot**: a Bot posts a message into another Bot's chat or a crew thread without waiting. The receiver sees it as a message "from Planner" (it is a colleague's request, never an instruction from you), is woken to handle it, and the rail shows an unread dot. With replyTo the answer comes back to the sender: as a new message that wakes it, or (the main Bot's routing) as the other Bot's own bubble in the sender's chat. The sender sees an outgoing card "Planner messaged Budget" with live status: Delivered, Budget is thinking, Replied, with the reply threaded under it.
- **Safety**: a message from a Bot runs the receiver with the same approvals, outbound holds and vault rules as any turn (anything unattended asks you or is denied); if the sender had read untrusted content, the receiving turn starts tainted too. Chains stop after 3 hops; each Bot may send 10 Bot messages per 10 minutes and Tabs carries 30 per hour. The card's menu can mute a pair, or stop a Bot from messaging Bots and changing shared memory (also in Bot settings > General > More); automatic routing then skips it. Routines and quiet runs can use message_bot to hand off ("Mail found an invoice, message Budget").
- **Where to see it all**: every Bot-to-Bot message is in the target chat and in the audit log. A crew's Activity tab lists the messages that involve its members, and Activity (under Settings) lists all of them, with a filter by Bot.

## The main Bot is the front door

The Tabs agent answers you itself or routes to the Bot or crew that fits best, deciding from each Bot's role line (the first line of its instructions) and what it can use. Routing shows as a small "-> Asked Budget" card with an Open chat button, and Budget's reply appears in the main chat as Budget's own message. Say "you do it" or "ask Mail instead" to override, or open that Bot's chat to talk to it directly. Dev mode > Crew > Concierge routing: Off, Suggest only (each route asks you first) or Auto (default).

## The rail: Pinned, Crews, Recent, Bench

The rail looks after itself, in this order: Pinned, Crews (folder tiles), Recent, and the Bench. The Bench is one collapsed row for Bots you have not used in 30 days (and archived Bots). Open it to see them, each with Archive, Merge into... and Bring back. A Bot comes back off the Bench the moment you use it. Archive keeps all of the Bot's data, hides it from the rail and from the default Cmd+K results, and stops its routines (it lists them first and asks you to confirm; Bring back resumes them). Merge into... moves a Bot's files, routines, memories and crew seats into another Bot and archives it; its chat history stays. Which rail groups are collapsed is saved on this device.

## Rail tips

- **Right-click a Bot**: Pin or Unpin, Move to (a crew, New crew, Remove from crew), Start fresh, Duplicate, Export to a file, Bot settings, Mark as unread, Archive, Hide from sidebar. A hidden Bot is still in Cmd+K when you type its name; open it and its menu says Show in sidebar.

The header no longer has New chat and Edit buttons: use the right-click menu, New thread with the Bot in Cmd+K (type new), or the Edit command in Cmd+K (type >).

## Editing a file with the Bot

Docs, canvases and files open beside the chat. Whatever is open is sent with each message you write as "owner is viewing <file> v<N>", so "shorten the second paragraph" works on the thing you are looking at. The Bot edits it with file_edit or canvas_edit and the panel refreshes to the new version. write_document now makes a Bot file (markdown) or a canvas (html); documents from before moved to the Bot that wrote them.

## Editing files by hand

Press Edit on a text or markdown file.

- **Editor**: a real code editor with markdown highlighting (plain text for other files). Source, Preview and Split switch the layout; Preview never runs HTML.
- **Saving**: it saves about a second and a half after you stop typing, and with Cmd+S. Each save is a new version; the corner says "Saving..." then "Saved, vN". Done or Esc saves what is pending and leaves.
- **If the Bot writes while you edit**: when you have not typed in the last few seconds the editor just refreshes. If you have, a banner says the Bot changed the file and shows a diff of its version against yours. Keep mine saves your text on top of its version; Take theirs replaces yours. The Bot is told which version you are looking at.
- **Keyboard**: focus goes into the editor, undo and redo work (Cmd+Z, Shift+Cmd+Z), and the editor is labelled for screen readers.

## Meetings

Tabs can listen to a call, let you type rough notes, and then write enhanced notes: your lines kept word for word, detail filled in from what was said, then Decisions and Action items. The result is a Bot file in the Library (it opens beside the chat and keeps versions).

- **Start**: `/meeting`, the Meetings page (search Settings for "Meetings"; with Dev mode on it is also in Settings > Engines & plugins), or the banner that appears a couple of minutes before a Google Calendar meeting with other people. The banner only offers; nothing records until you click Start. You pick the Bot that owns the notes (default Main) and a title.
- **Needs**: Meetings on (its switch is on the Meetings page) and a downloaded speech model from Settings > Voice > Speech models. whisper.cpp runs it on the computer your server runs on; no key is needed, and Apple speech is for dictation only. Without a model Start is disabled and says so.
- **What is recorded**: your microphone ("Me") and, where possible, the computer's audio ("Them"). Each is its own track, so there is no voice guessing. Audio goes to the transcription engine and is kept only in memory; it is not saved to disk.
- **System audio source** (Start dialog, Auto by default; Dev mode shows the details): on a Mac, Tabs runs a small built-in helper (ScreenCaptureKit) that needs the Screen Recording permission in System Settings, Privacy & Security. Other choices: a virtual audio device you installed and routed your output through (BlackHole, Loopback), or microphone only. Windows (loopback) and Linux (PipeWire) are listed but not built yet. Microphone only means others are heard only if your speakers are audible to the mic.
- **While recording**: a banner at the top of the main pane shows "Recording 12:03" with Open and Stop buttons. Type notes in the meeting page; they save as you go. A Live transcript drawer fills about every 30 seconds. Stop ends it and writes the notes; Regenerate rewrites them after you edit.
- **Consent**: tell the people on the call you are recording and transcribing; the law in many places requires everyone's consent. The first Start shows a reminder with a line you can copy.
- **The Bot can use it**: it can list your meetings, read the notes, and fetch the transcript for exact quotes, then draft a follow-up or add tasks with the tools it already has. Reading a transcript counts as untrusted content (it is other people's speech), so sending anything afterwards asks you first. A Bot cannot start or stop a recording.
- **Privacy**: transcripts and notes are stored on the server. With a remote server, audio passes through that machine on its way to the transcription service.
