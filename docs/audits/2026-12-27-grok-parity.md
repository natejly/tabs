# Grok Bot parity audit (2026-12-27)

What Grok Bot can do that Tabs cannot, what Tabs already does better, and what is worth building for one owner. Read-only audit; no product code was changed.

Tabs was read at `origin/build` `b50727f13` (2026-12-26). **Nothing was run**: every "Tabs has" below means the code is present and wired, not that it was seen working.

## Summary

| Area | Rows | Ahead | Equal | Partial | Missing |
|---|---|---|---|---|---|
| Chat and models | 4 | 1 | 1 | 2 | 0 |
| Voice | 5 | 0 | 2 | 1 | 2 |
| Memory | 2 | 1 | 0 | 1 | 0 |
| Files and documents | 5 | 1 | 1 | 3 | 0 |
| Images and video | 2 | 0 | 0 | 0 | 2 |
| Web and X | 2 | 0 | 1 | 0 | 1 |
| Browser and computer | 6 | 2 | 1 | 2 | 1 |
| Vault and buying | 3 | 1 | 0 | 1 | 1 |
| Code | 2 | 1 | 0 | 0 | 1 |
| Connectors | 5 | 0 | 1 | 2 | 2 |
| Routines and initiative | 4 | 0 | 3 | 1 | 0 |
| Several Bots | 3 | 2 | 1 | 0 | 0 |
| Sharing and channels | 3 | 0 | 0 | 1 | 2 |
| Phone and notifications | 4 | 0 | 0 | 3 | 1 |
| Permissions, data, meetings, platforms | 4 | 2 | 0 | 2 | 0 |
| **Total** | **54** | **11** | **11** | **19** | **13** |

Tabs is at or past Grok Bot in core chat, memory, coding, multi-agent work and approvals. The gaps are in five places:

- **Reach into other apps.** Tabs lists 12 connectors and none has been verified against the live service. There is no Outlook.
- **Waking on events.** Three app events can start a routine: new Gmail, a new text (Mac) and a watch that changed.
- **Making media.** No image or video generation, and no transcript of an attached recording.
- **Being there when the laptop is not.** Grok Bot runs on a hosted computer. Tabs runs where the owner runs it.
- **Reaching the Bot, and the Bot reaching out.** No messaging channel, Bot email address, shareable link, phone calls or meeting joining.

### Verdicts

- **Ahead**: Tabs does more, or does it more safely.
- **Equal**: same job, differences do not matter to one owner.
- **Partial**: exists but limited, off, unverified, or one platform only.
- **Missing**: no way to do it.

## What "Grok Bot" is

Grok Bot is xAI's personal agent app at [grok.com/product/bot](https://grok.com/product/bot). It is not the Grok chat app and not Grok Build: the [FAQ](https://docs.grok.com/grok-bot/faq) calls Grok and Grok Bot "two different apps". A user has several persistent Bots that share one cloud computer, with chat, memory, routines, connectors and phone apps.

The repo points to the same product:

- The first `docs/SPEC.md` (commit `b4b41fc04`, 2026-10-20) describes "A personal agent app… Same architecture, same product loop, Claude instead of Grok". Its main Bot was named "Grok" and its data folder was `~/.grokbot-clone`.
- `Library/Application Support/Grok Bot` is on the protected-folder lists (`p/claude-code/secretpaths.ts:12`, `p/inline-complete/filters.ts:11`).
- The rename to the current name is commit `23699f7e5` (2026-10-23).

The original spec put connectors, voice calls, Slack/Teams, iMessage, 1Password and auto-update out of scope. Several have been built since, so that list is no longer a guide to what is missing.

## Sources and shorthand

- **CL date**: an entry in the official [changelog](https://grok.com/product/bot/changelog) ("Updated Dec 20, 2026"; entries from 2026-08-12 to 2026-12-20). The date is the entry's.
- **D:page**: `https://docs.grok.com/grok-bot/<page>`, fetched 2026-12-27. These pages carry no date of their own.
- `p/` = `packages/server/src/plugins/`, `srv/` = `packages/server/src/`, `ui/` = `packages/desktop/src/renderer/src/`.

"No tool found" means a search of the server, desktop, protocol, iOS and guide sources returned nothing relevant.

## Comparison

### Chat and models

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 1 | Choosing the model | None; it routes each task itself (D:faq) | Per Bot and per chat: Claude and ChatGPT plans, Cursor and Grok CLIs, local models, OpenAI-compatible servers (`srv/providers/models.ts`, `p/local/index.ts`) | Ahead | |
| 2 | Threads, replies, reactions, @mentions, search | Yes (D:chat-and-collaboration) | `p/botthreads`, core `react`, `reply_to`, `conversation_search` | Equal | |
| 3 | Copying or sharing a Bot | Template link anyone can add (CL 2026-08-28) | Built-in templates only (`ui/lib/templates.ts:11`) | Partial | Export, import and duplicate a Bot |
| 4 | App languages | 38 (D:faq) | 11 (`packages/desktop/src/shared/locales`) | Partial | 27 languages |

### Voice

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 5 | Dictation | Yes (CL 2026-08-14) | On-device whisper (`p/transcription`, `p/voice`) | Equal | |
| 6 | Live voice chat | Desktop and phone (D:chat-and-collaboration) | Talk mode on desktop and iPhone. Replies use the Mac's `say` voice (`packages/desktop/src/main/sayVoice.ts`). The live OpenAI path cannot run: `getOpenAiKey` always returns `undefined` (`p/transcription/key.ts:4`) | Partial | A natural voice, and a working live transcription path |
| 7 | Read a reply aloud | CL 2026-12-18 | `ui/plugins/voice/ReadAloudBar.tsx` | Equal | |
| 8 | Voice memos | CL 2026-11-03 | No code found | Missing | Send and receive audio messages with a transcript |
| 9 | Phone calls to businesses | Live transcript, take over, recording; some countries (CL 2026-11-02, D:chat-and-collaboration) | No code found | Missing | All of it |

### Memory

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 10 | Remembering | Per Bot plus a few shared facts; no memory screen (D:bots) | Per Bot and shared, editable page, untrusted notes kept apart, export (`p/memory`) | Ahead | |
| 11 | Import from another assistant | Copy a prompt, paste the answer (CL 2026-10-26, 2026-10-27) | Import takes only Tabs' own JSON-lines file (`p/memory/index.ts:238`) | Partial | The prompt, and a parser for plain text |

### Files and documents

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 12 | Read PDFs, Office files, images | Yes (D:files-and-results) | `srv/uploads/detect.ts`, `p/files` | Equal | |
| 13 | Understand audio and video files | Accepts audio up to 250 MB and video up to 1 GB (D:files-and-results) | Audio is stored with no text (`srv/uploads/detect.ts:22`). Video is not an accepted attachment (`srv/uploads/limits.ts:27`) | Partial | A transcript for audio; video frames and speech |
| 14 | Slides | PowerPoint and Google Slides (CL 2026-10-07); edits Google Slides in place (CL 2026-12-11) | PowerPoint only, with rendered checks (`p/genui`, `deck_*` tools) | Partial | Google Slides |
| 15 | Library | Per Bot, with pins (D:files-and-results) | Files, versions, Trash, search, Drive backup (`p/files`, `p/librarybackup`) | Ahead | |
| 16 | Put a file in cloud storage | Drive, OneDrive, SharePoint (D:files-and-results) | Drive search and read; Docs and Sheets create (`p/google/tools.ts:497-603`) | Partial | Upload a file to Drive; all of OneDrive |

### Images and video

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 17 | Create images | Yes, with reference pictures (D:files-and-results) | None: `docs/llm-calls.md` "Not present", asserted by `srv/personas/scenarios.test.ts:64`. A Codex coding session can return a picture (`p/codex-cli/query.ts:256`), but the chat path turns it off (`p/codex-cli/chat.ts:51`) | Missing | A Bot tool |
| 18 | Create video | 1 to 15 s, 480p or 720p (CL 2026-10-22, D:files-and-results) | No code found | Missing | All of it |

### Web and X

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 19 | Web search and fetch | Yes | Provider search, Claude plan search or Brave (`p/web/index.ts`) | Equal | |
| 20 | Search and read X | No X account needed (CL 2026-10-11) | No code found | Missing | An X search tool |

### Browser and computer

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 21 | Browse, watch, take over | Cloud browser (D:computer-and-apps) | In-app browser with hand-off and login sharing (`p/boathouse-browser/tool.ts`) | Equal | |
| 22 | A computer that is always on | Hosted; works with the laptop closed (D:how-grok-bot-works) | A box that stops after 30 idle minutes (`p/computer/docker.ts:162`) and starts only on a yes (`docs/guide/computer.md:7`). `p/botcomputer` keeps a home folder on whichever machine runs the server | Partial | A hosted server ("Later" in `docs/features.md`), and a box that background work may wake |
| 23 | Separate computer per Bot | One shared by all Bots | One each (`p/computer`, `p/botcomputer`) | Ahead | |
| 24 | Act on the owner's own computer | Commands, with ask, always or never (D:approvals-security-and-privacy) | Shell and files with undo (`p/mac`), and native app control on a Mac (`p/computer/desktop.ts:142`) | Ahead | |
| 25 | Point at something on screen and ask | macOS (CL 2026-12-11) | Quick-entry window and Mac screenshots (`packages/desktop/src/main/quick-entry.ts`, `snapShot.ts`) | Partial | Picking one element or window as the subject |
| 26 | Teach by demonstration | Record up to 10 min into a draft skill; gradual rollout (D:skills-routines-and-automations) | No code found. Bots can propose written skills | Missing | Recorder and skill draft |

### Vault and buying

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 27 | Fill logins and cards | By reference, but the Bot can see card numbers in app chats, and items cannot be limited to one Bot (D:vault) | Values never reach the Bot; limits per Bot, tool and site; 1Password (`p/vault/tools.ts`, `p/vault/store.ts:30`) | Ahead | |
| 28 | Import saved logins | CSV (D:vault) | Chrome logins only (`p/chromeimport`) | Partial | CSV from a password manager |
| 29 | Shopping, flights, hotels, tables | Order and booking cards, auto-approve (CL 2026-10-27 to 2026-12-16) | Through the browser only; payment clicks always ask (`p/computer/tool.ts:306`) | Missing | Structured search and checkout |

### Code

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 30 | Coding work | Handed to Grok Build cloud agents (D:apps) | Claude Code, Codex, Cursor, Grok CLI and ACP sessions with diffs, PRs and terminals (`p/claude-code`, `p/codex-cli`, `p/acp-engine`) | Ahead | |
| 31 | Build and host a web app | Hosting, database, sign-in, secrets, security check (D:apps, CL 2026-12-14) | Can write one in a coding session; no hosting | Missing | Publish step |

### Connectors

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 32 | Ready-made connectors | Large marketplace (D:computer-and-apps) | 12 entries, **all `"status": "unverified"`** (`p/integrations/catalog.json`). Six have no blocker: Notion, Linear, Sentry, Airtable, Context7, DeepWiki. Slack needs the owner's own app. Atlassian, Figma, Asana, HubSpot and Microsoft 365 are blocked | Partial | A live check of each; more entries |
| 33 | Outlook, OneDrive, Teams | Yes (CL 2026-09-26, D:computer-and-apps) | Catalog entry with no server address, marked as needing an organization admin | Missing | A Microsoft plugin |
| 34 | Google | Gmail, Calendar, Drive, Docs, Sheets, Slides. One Gmail mailbox at a time (D:computer-and-apps; D:routine-triggers words this differently) | Gmail, Calendar, Tasks, Drive, Docs, Sheets with several accounts and per-Bot limits (`p/google`) | Equal | Slides is row 14 |
| 35 | Custom MCP | HTTP, legacy SSE, stdio, OAuth, elicitation, MCP Apps (D:mcp) | HTTP, stdio, OAuth, elicitation, MCP Apps (`p/mcp/servers.ts:52`) | Partial | The legacy SSE fallback, so older remote servers cannot connect |
| 36 | The Bot's own email address | `@mail.grokbot.com`, send with approval, start routines (CL 2026-10-11) | No code found | Missing | All of it |

### Routines and initiative

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 37 | Schedules | 5 min apart at least, 50 per Bot (D:routine-triggers) | 15 min apart at least (`packages/protocol/src/index.ts:966`) | Equal | |
| 38 | Start on an event | Slack, GitHub, Teams, Linear, Sentry, PagerDuty, Bot email, Gmail, webhook (D:routine-triggers, CL 2026-11-30) | Webhook with filters and signatures (`p/routines/hookrules.ts`), Gmail (`p/google/gmail-trigger.ts`), new text (`p/imessage/trigger.ts`), watch changed (`p/watches/index.ts:21`) | Partial | App events for GitHub, Slack, Linear, Sentry, calendar and Outlook. Webhooks need a public address: "Replay held webhooks" exists (`p/routines/index.ts:144`) but no relay in `packages/cloud` holds any |
| 39 | Watch a page or app | 15 min for pages, 10 min for apps (D:routine-triggers) | Repos, PRs, issues, CI, pages, logs, commands (`p/watches/engine.ts:84-125`) | Equal | |
| 40 | Checking in unasked | Primary Bot reads connected apps and offers work (D:initiative) | Mail, calendar and task check-ins, off by default (`p/proactive/sweep.ts:20`); daily brief; `suggest` cards | Equal | |

### Several Bots

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 41 | Group chats | 2 to 6 Bots (D:chat-and-collaboration) | Crews with a brief, shared files and turn limits (`p/crew`) | Ahead | |
| 42 | Bots asking Bots | Yes | `ask_bot`, `message_bot`, routing by the main Bot (`p/agents/botmsg.ts`, `p/crew`) | Equal | |
| 43 | Long multi-step work | Tasks | Missions, durable workflows (Labs), background subagents (`p/missions`, `p/workflows`) | Ahead | |

### Sharing and channels

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 44 | Share a page by link | Private, team or public (D:pages, D:make-and-share-a-page) | `share_page` writes a local HTML file and returns its path (`p/files/share.ts:38`) | Missing | A hosted link |
| 45 | Live pages | Numbers update on open; buttons run a routine or an app action; comment on a part (D:pages, CL 2026-12-03) | A routine can refresh a canvas (`p/canvas/live.ts`); Point notes. Canvases have no network and their buttons only draft a message | Partial | Live data and action buttons |
| 46 | Talk to the Bot from another app | Slack (CL 2026-12-20), Teams, tagging on X, X Chat (D:tag-on-x) | None. `telegram` is only a leftover platform value (`packages/protocol/src/index.ts:2999`) | Missing | Any inbound channel |

### Phone and notifications

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 47 | Phone app | iPhone, iPad and Android from the stores (D:mobile) | iPhone app the owner builds with Xcode (`ios/SETUP.md`) | Partial | Store or TestFlight build; Android |
| 48 | Use the phone's own data | Calendar, contacts, location, alarms; iPhone reminders, Home and Health (D:mobile, CL 2026-12-04) | iOS app imports none of those frameworks | Missing | All of it |
| 49 | Siri, widgets, Live Activities, share sheet | Yes; Apple Watch (CL 2026-12-15) | One Siri shortcut (`ios/Boathouse/App/TalkIntent.swift:23`), widgets, share sheet; Live Activities need an Apple team key (`p/liveactivity`) | Partial | More shortcuts, Watch |
| 50 | Push alerts | Native; the phone is told about 3 min after the desktop (D:settings-and-notifications) | ntfy app, headline only, quiet hours (`p/notify`) | Partial | Native push; hold the phone alert while the desktop is in use |

### Permissions, data, meetings, platforms

| # | Capability | Grok Bot | Tabs | Verdict | What is missing |
|---|---|---|---|---|---|
| 51 | Approvals | Auto review with 20 allow and 20 ask rules (D:approvals-security-and-privacy) | Grants per Bot and chat, plan mode, send undo, taint tracking, Stop all (`srv/approvals.ts`, `srv/http.ts:348`) | Ahead | |
| 52 | Where data lives | xAI's cloud; cloud storage is required (D:get-started) | The owner's machine, encrypted backup and sync (`p/backup`, `p/cloudsync`) | Ahead | |
| 53 | Meetings | Joins Meet, Zoom and Teams, answers in chat (CL 2026-11-11, D:meetings) | Records locally, live transcript, notes; off by default (`p/meetings`) | Partial | Joining a call when the owner is not there |
| 54 | Desktop platforms | macOS Intel and Apple silicon, Windows, Linux (D:get-started) | macOS arm64 and Linux (`scripts/package.mjs:15`) | Partial | Windows, Intel Mac |

Grok Bot also lets a typed "yes" approve a single open card (CL 2026-12-14). Tabs deliberately does not (`srv/approvals.ts:679`). That is a safety choice, not a gap.

## Ranked gaps

Ranked by value to one owner against effort. Effort: **S** about one PR, **M** a few PRs, **L** a project. Value and effort are my judgment, not measured.

| Rank | Gap (row) | Value | Effort | Plugin | Cost or account |
|---|---|---|---|---|---|
| 1 | Verified connectors, plus Outlook (32, 33) | High | S for the six open ones, M for Outlook | `integrations`; new `microsoft` | A Microsoft app registration |
| 2 | More events that start routines (38) | High | M | `routines`, `watches`, `google`, `cloudsync` for the relay | None, or the owner's Cloudflare account |
| 3 | Image creation (17) | High | S to M | new `images` | ChatGPT plan; uses its limits |
| 4 | Work that continues with the laptop closed (22) | High | M for waking the box, L for hosting | `botcomputer`, `computer` | A second machine or a server |
| 5 | Understanding recordings (13) | Medium | S for audio, M for video | `files` with `transcription` | None |
| 6 | Live pages and share links (44, 45) | Medium | M | `canvas`; hosting beside `cloudsync` | The owner's Cloudflare account |
| 7 | Messaging a Bot from another app (46) | Medium | M | new `telegram` | Free Telegram bot |
| 8 | Calendar, reminders, contacts, location on the phone (48) | Medium | L | new `phone`, plus iOS | A signed iOS build |
| 9 | Teach by demonstration (26) | Medium | M to L | new `teach`, over `boathouse-browser` and skills | None |
| 10 | A Bot email address (36) | Medium | M | new `botmail` | A domain and Cloudflare |

### Notes on the top ten

1. **Connectors.** The connection code exists; no one has signed in to a real workspace (`docs/integrations-handoff.md`, "Remaining live check"). Sign in to Notion, Linear, Sentry and Airtable, call one read tool, disconnect, then mark each verified. For Outlook, Microsoft's [permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference) (read 2026-12-27) says delegated `Mail.Read` needs no admin consent and works with personal accounts. So a direct plugin like `google` avoids the blocker in the catalog. A work tenant may still block it, as it can for Grok Bot (D:computer-and-apps).
2. **Events.** Start with what needs no public address: "event starts in N minutes" from Google Calendar, and GitHub PR, issue and CI events, which `watches` already polls. Then add ready-made webhook setups for Linear, Sentry and PagerDuty, and the missing relay, so "Replay held webhooks" has something to replay.
3. **Images.** Pasted API keys were removed on purpose (merge `ddae1f439`, 2026-11-28), so use the ChatGPT plan through Codex. OpenAI's [Codex pricing page](https://developers.openai.com/codex/pricing) (read 2026-12-27) says built-in image generation counts toward the same limits, uses 3 to 5 times as much as a similar turn, and is not on the Free plan. `p/codex-cli/extras.ts:33` already turns such an image into a media row. **Unproven:** that Codex will do this from a Bot tool rather than a coding session. Test that first. `scenarios.test.ts:64` must change with it.
4. **Always on.** The cheap half is letting an approved routine wake its own box, instead of asking each time. `tabs serve` on a second machine covers the rest today. Hosting is a product decision about where secrets live, already listed in `docs/features.md`.
5. **Recordings.** Whisper already runs locally for dictation and meetings; nothing connects it to attachments.
6. **Pages.** Keep canvases without network access. Let the server fetch the data and pass it in, and run each button as a normal approved tool call. Hosting is a separate, second step.
7. **Messaging.** Telegram's `getUpdates` pulls messages, so it needs no public address ([bot FAQ](https://core.telegram.org/bots/faq), read 2026-12-27). Accept one paired account only, and never take approvals from it.
8. **Phone.** Reminders and calendar first. The iPhone app must be open for these in Grok Bot too (D:mobile).
9. **Teaching.** Record the Bot browser's own actions and page snapshots rather than video, and leave out typed values.
10. **Email.** Cloudflare's [email pricing](https://developers.cloudflare.com/email-service/platform/pricing/) (read 2026-12-27) lists unlimited inbound mail on the free plan. Sending to anyone else needs the paid plan. Treat all inbound mail as untrusted.

### Small wins, each S

- Legacy SSE fallback for MCP servers (35): `mcp`. It may also unblock Jira and Confluence, whose catalog entry says Tabs cannot use their connection type; not confirmed.
- Memory import prompt and plain-text parser (11): `memory`.
- Drive upload (16), then Google Slides (14, closer to M): `google`.
- Duplicate a Bot, and export or import it as a file (3): `agents`.
- CSV login import (28): `vault`.
- Hold the phone alert while the desktop is in use (50): `notify`.
- Remove or repair the dead live-voice path (6): `voice`, `transcription`.

### Needs a paid API or account

| Gap | What it needs |
|---|---|
| X search (20) | xAI API key. [$5 per 1,000 posts and $10 per 1,000 profiles](https://docs.x.ai/developers/tools/x-search), plus tokens (read 2026-12-27). S once keys are allowed |
| Phone calls (9) | A phone carrier plus a live voice model. Twilio lists [$0.014 a minute](https://www.twilio.com/en-us/voice/pricing/us) for US calls (read 2026-12-27). L, with consent and recording law to handle |
| Video creation (18) | A paid video API. Not priced here |
| Natural live voice (6) | A paid voice API, or a good local voice model |
| Native push and store builds (47, 49, 50) | A paid Apple developer account (`docs/features.md` says so for push) |

The first four would also reverse the "no pasted API keys" decision, so they need the owner's say first.

### Not worth doing for one owner

- **Team Bots, admin controls, SSO, Teams and Slack apps for a workspace.** They serve companies.
- **Tagging @bot on X, X Chat.** Tied to xAI's own network.
- **Shopping, flight, hotel and restaurant cards (29).** Each needs a commercial partner. The browser with an approval covers the odd purchase.
- **Hosting web apps with a database (31).** A coding session can deploy to the owner's own host.
- **Windows, Android, Apple Watch, 27 more languages (4, 47, 49, 54),** unless the owner uses one.
- **Joining meetings (53).** L, and local recording already covers calls the owner attends.
- **A typed "yes" as approval.** Weaker than what Tabs has.

## Where Tabs is already ahead

- **Model choice** (1), including plans the owner already pays for and local models.
- **Coding** (30): five engines, with diffs, PRs and terminals.
- **Memory the owner can read and edit** (10). Grok Bot has no memory screen.
- **Secrets** (27): a Bot never sees a card number, and each secret can be limited to a Bot, tool and site.
- **Isolation** (23): a computer per Bot instead of one shared by all.
- **The owner's own computer** (24): files with undo and native Mac app control.
- **Approvals and taint tracking** (51).
- **Crews, missions and workflows** (41, 43).
- **Library** (15): versions, Trash and backup.
- **Data on the owner's machine** (52).

## Keeping parity checked

Use three layers. None is built yet.

1. **A checklist in the repo.** `packages/server/src/eval/parity/rows.json`, one entry per row above: id, capability, source URL, date checked, verdict, and a probe such as `{"tool": "gmail_send"}`, `{"trigger": "google:gmail.new_mail"}`, `{"connector": "notion"}` or `{"manual": "why"}`.
2. **A test that keeps it honest.** `parity.test.ts` loads `BUILTIN`, the way `p/contract.test.ts` does, and fails in both directions: when an "equal" row's tool is gone, and when a "missing" row's tool now exists. `scenarios.test.ts:64` already does this for images. It needs no model or network, so it can run in the normal unit tests. A connector row counts as equal only when its catalog status is `verified`.
3. **An eval per row that matters.** Two existing harnesses fit, with limits:
   - `src/eval/loop` runs the real loop with a scripted model and recorded tools. It can prove that a tool asks for approval or recovers from an error. It cannot prove that a model picks the right tool.
   - `src/eval/replay.ts` can run a recorded chat against a real model and assert `toolCalled` (`eval:replay replay --real`). It costs money, so run it before a release, not per PR.

To notice new Grok Bot features, set a Tabs watch on the changelog page and have it list entries that match no row. To notice real gaps, read what `log_capability_gap` collects (`p/selfimprove/index.ts:82`): it records what the owner asked for and a Bot could not do. That is a better ranking signal than any competitor's changelog.

## Not confirmed

- **Tabs behavior.** No app, test or sign-in was run. macOS and iPhone features were read on Linux.
- **Grok Bot behavior.** Taken from its own docs and changelog, not from using it. Some features roll out gradually or by plan or country.
- **First ship dates.** The changelog often records a fix before any "new" entry. Where no "new" entry was found, the docs page is cited instead.
- **Launch dates and prices of Grok Bot.** Secondary sources disagree, so none is used here.
- **A texting line.** One entry (CL 2026-12-16) mentions Bots "answering the texting line". No docs page describes it.
- **Gmail accounts in Grok Bot.** The connector page says one mailbox at a time; the trigger page says "any Gmail account you connected".
- **Docs not read in full:** Team Bots, Microsoft Teams and the enterprise security pages. They cover company features.
- **"No code found"** rests on searching for names. A feature under an unexpected name could have been missed.
