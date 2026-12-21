# General-purpose default: what the code does today (2026-12-20)

Source: `P/wt.noindex/int-base-1220` (origin/build f1961cda9), read only. `P` = `/Users/natejly/Desktop/personal-agent`. In this file `S/` = `packages/server/src/`, `R/` = `packages/desktop/src/renderer/src/`, `PR/` = `packages/protocol/src/`, `D/` = `packages/desktop/src/`. Every line number is in CODE unless the text says MA-1.
Owner request, 2026-12-20: "also by default this should be a general purpose agent put pr's only in coding tabs plz".
Method: I read the files cited. Nothing was run, built or tested. Claims I could not confirm from source are marked UNVERIFIED.
Also read: `wt.noindex/ma-1` (one commit, 2a38a056b), `audit-1219/design/model-agnostic.md`, `audit-1219/DECISIONS.md`.

## 0. Summary (the answer in ten lines)

1. A new owner gets one Bot, "Tabby", with an empty persona, a model field that follows Settings, and a plugin list that includes the whole coding family (Claude Code, Codex, Grok CLI, Cursor CLI, ACP, Code MCP). So it is a general Bot that carries coding tools, a coding guide paragraph and coding lines in the base prompt. It is not a coding Bot, but it is not a clean general-purpose Bot either.
2. Onboarding is five steps (Welcome, Connect a model, Bring your browser, Connect your apps, Meet your first Bot). None asks for a folder or repo. A separate "Coding agents" sign-in dialog exists only in Settings > Get started.
3. The default model is `claude-cli:claude-opus-5-5` (the Claude plan), whatever is connected. With the plan off the first chat throws. MA-1 (in flight) changes the read-time model only.
4. A "coding tab" is a Stage item of kind `code`, `ref` = the coding session id, plus companion kinds `codeview` (Diff, Files, Pull request) and `terminal`. The data model is `CodeSession` (a record in `claude_code_sessions`) inside a `CodeRepo` (a "project"). A Bot chat is not a tab at all.
5. There are 22 tab kinds (section 2.4). Five of them are git-flavoured and always registered: `code`, `codeview`, `pulls`, `issues`, `issue`.
6. Pull-request surfaces fall in three groups (section 3). Coding-tab only: the header chip, the Details panel, the Diff view, the composer slash commands and the `#` picker, the "Pull request" view. Wider than the coding tab, gated by nothing but a plugin: the `code` and `code_pr` agent tools, the claude-code guide text, the repo-list context block, PR links in every chat, the Pull requests and Issues sidebar footer links (shown to everyone), the Pull requests launcher in every Bot's Details tab, the macOS "Coding Actions" menu, the iOS "Pull requests" row.
7. Nothing in the app gates a PR surface on "this is a coding tab". The gates that exist are: the session has a git folder (`vcs !== 'none'`), the plugin is on app-wide, a per-Bot plugin list, and Dev mode for one view.
8. Leaks beyond PRs (section 4): base prompt lines 11, 25, 34 and 52; the claude-code `guide` and `context` blocks; seven coding tools offered to the default Bot; the "Start a coding task…" row on every New tab; the Coding pane; a Coding engine and model field in every Bot's editor; a "Coding" Bot template; the greeting that lists the Bot's apps.
9. Generic hooks that can carry a gate already exist (section 5): `ToolDef.when`, `PluginManifest.context` and `guide`, `defaultEnabled`/`partOfCore`/`alwaysOn`, `agent.plugins`, `onAgentCreate`, `registerTabKind`, desktop `screens` slots, `registerPanelSurface`. The renderer has no per-Bot plugin gate except a one-off `plugins.includes('computer')`.
10. DECISIONS.md (2026-12-19, "Match T3 fully") told builders to build the PR list, review and Issues surfaces. The owner's new line reverses the placement, not the build. That conflict is listed in section 6.

## 1. What a new owner gets by default

### 1.1 Onboarding steps

- Step list: `ONBOARDING_STEPS = ['welcome','model','browser','apps','bot']` at `PR/index.ts:66`.
- Server: plugin `onboarding` (`S/plugins/onboarding/index.ts:46-58`: `hidden`, `defaultEnabled: false`, not suggestable). `settle()` (`S/plugins/onboarding/state.ts:32-35`) decides once per data root: a fresh root stays "not done"; any existing message, extra Bot, owner memory, stored settings, Google account or paired iPhone marks it done (`index.ts:16-26`, `state.ts:14-16`).
- Renderer: `R/components/onboarding/Onboarding.tsx:20-87` is a full-screen modal, mounted at `R/App.tsx:157`. Esc and "Skip setup" call `finish()` (`Onboarding.tsx:40-46, 58-66, 76`), which calls `api.completeOnboarding()`, selects the main Bot and, if the owner typed a first message in step 5, sends it.
- The five screens (`Onboarding.tsx:79-83`):
  1. Welcome: `Welcome.tsx:10`, "Everything is a tab. Chat with AI Bots that can use the web for you, in a browser that stays yours." No coding words.
  2. Connect a model: `Connect.tsx:14-17`. Rows: Claude plan and ChatGPT plan only. `connectLogic.ts:3` has a third route, `key`, that is not in the rows. MA-1 (ma-1 commit) adds a Local model row and Cursor and Grok hints. Continue is disabled until a route is connected (`Connect.tsx:83`); "Do this later" skips.
  3. Bring your browser: `BringBrowser.tsx:5-15`, the Chrome import sheet inline (desktop app only).
  4. Connect your apps: `ConnectApps.tsx:12-35`, cards from `connectableApps()` (`appsList.ts:4-5`): apps with a connect descriptor, plus connected accounts and apps. Optional.
  5. Meet your first Bot: `MeetBot.tsx:15-66`. Name field (max 40, `faces.ts:4`), six faces (Pebble, Kite, Clover, Drip, Hex, Moss, `faces.ts:7-14`), an optional first message, a shortcuts list. Only changed fields are written (`faces.ts:23-28`). The default name shown is the Bot's own, "Tabby".
- Not part of the wizard: `R/components/onboarding/CodingAgents.tsx` and `CodingAgentsMore.tsx` (numbered install and sign-in steps for Claude Code and Codex) and `PhoneAccess.tsx`. They are opened from Settings > Get started (`R/pages/SettingsGetStarted.tsx:8, 44-47`, row "Coding agents"). The Settings checklist `R/components/SetupChecklist.tsx` (`R/pages/Settings.tsx:195`) is about Bot computers and the model, not coding (`setupChecklistLib.ts:8-14` shows the "Bot computers" row).
- No step asks for a folder, a repo, a GitHub sign-in or a coding engine. The word "coding" does not appear in the five screens.

### 1.2 The first Bot (and any later Bot)

- Creation: `ctx.agents.ensureMain()` at boot (`S/ctx.ts:180`) calls `create({ name: 'Tabby' }, true)` (`S/agents.ts:48-53`). Stock names `Grok`, `Stroke`, `aboathouse` are renamed to `Tabby` on boot (`agents.ts:52`).
- Fields set by `Agents.create` (`agents.ts:55-86`): `instructions: ''` (line 61), `model: ''` meaning "follow Settings.model" (line 62), `autoMode` on (line 70), `plugins` = `ctx.plugins.defaultIds()` (line 71, wired at `S/ctx.ts:132`), `proactivity` = `DEFAULT_PROACTIVITY` (line 73). No role, no persona, no skills, no `codingEngine` unless the input has one.
- There is only one preset Bot: the main one. Other Bots come from `R/lib/templates.ts:13-60`, shown in the New Bot dialog (`R/components/BotEditor.tsx:371`) and as ⌘K "Template: <label>" rows (`R/lib/useCommands.ts:85, 137`):
  - "Coding": role "Writes and fixes code", instructions "Writes and fixes code with Claude Code sessions, each in its own git worktree.", badge `code`, plugins `['memory','computer','mac','web','files','code','claude-code']` (`templates.ts:13-26`).
  - "Inbox": plugins `memory, google, files, web, computer, mac, code`, no `claude-code` (`templates.ts:28-39`).
  - "Research": plugins `memory, web, retrieval, files, docs, computer, mac, code`, no `claude-code` (`templates.ts:41-52`).
  - Note the template plugin id `code` is the Code mode sandbox (the `execute` tool, `S/plugins/code/index.ts:130`), not coding sessions. `claude-code` is the coding plugin.
- Name, persona, system prompt of the default Bot (`S/prompt.ts`): the system is two blocks.
  - Block 1: `PRODUCT_PROMPT` (lines 7-56), identical for all Bots, or `PRODUCT_PROMPT_NO_BOX` (lines 59-63) when the `computer` plugin is off. `computer` is `defaultEnabled: false` (`S/plugins/computer/index.ts:83`), so the default Bot gets the no-box variant (`S/snapshot.ts:293`, `computer: active.has('computer')`).
  - Block 2: persona (lines 89-95): `Your name is Tabby.` plus owner instructions (none), the box line (skipped here), skills index, then every plugin `guide` that owns a tool in the turn (`S/snapshot.ts:290-293`). Plugin `context` blocks follow (`snapshot.ts:294`, `contextParts` `snapshot.ts:~262-272`).
  - For the default Bot the plugin guides include the claude-code `GUIDE` (`S/plugins/claude-code/index.ts:49-56`): "Coding sessions are run by you with the code tool … You do not merge. Never claim a push, pull request or merge happened unless code_status says so." That is coding text in the persona of a Bot with no repo.
- First message: no transcript row is seeded by `create`. The proactive plugin (`alwaysOn`, `S/plugins/proactive/index.ts:132`) writes a greeting as a plain assistant row: `onOnboardingComplete` for the main Bot (`proactive/index.ts:153`) and `onAgentCreate` for any other (`:152`). `greet.ts:9-12` asks the Background model for one or two sentences shaped by name, role, instructions and "the apps you can use", with the Bot's enabled non-core, non-hidden plugin names (first 8) as the list (`greet.ts:17-18`). On any failure the template is "Hi, I'm Tabby. What can I help you with?" (`greet.ts:13, 25`). With the Claude plan off the call fails and the template is used (inference from the default model, section 1.3; UNVERIFIED by run).
- Chat start: the empty chat fires a `greet` moment (`R/components/Chat.tsx:372-374`, character animation, `R/lib/moments.ts`). I found no starter cards in code; the comment at `Chat.tsx:247` mentions them but no component is present (UNVERIFIED).

### 1.3 Default model

- `DEFAULT_MODEL = 'claude-cli:claude-opus-5-5'` (`PR/index.ts:48`), used as `DEFAULT_SETTINGS.model` (`PR/index.ts:684`). The new Bot's own `model` is `''`, so `Settings.modelFor` falls to this (`S/settings.ts:593`, `globalModel()` at `:605-608` returns `DEFAULT_MODEL` for an unknown stored value).
- `claude-cli` is the Claude plan. The router refuses it unless the plan is on: `S/providers/router.ts:27-30` throws "Turn on Claude plan in Settings → Models first." So a new owner with only a ChatGPT sign-in or a local model has a first chat that fails until the model is changed. The model-agnostic design lists this as item 1 (`audit-1219/design/model-agnostic.md` section 2).
- MA-1 (ma-1 `2a38a056b`, not in CODE): `globalModel()` returns the first connected route's model when the stored value equals the default and the plan is off; `hasModelRoute` counts local, Cursor and Grok (`S/plugins/onboarding/models.ts` is 9 lines in CODE, counting only ChatGPT sharing or the plan, lines 6-9); the Connect step adds a Local row. It changes nothing about Bots, plugins or prompts. It touches `onboarding/index.ts`, `health/check.ts`, `providers/keys.ts`, `settings.ts` and the Connect UI.
- Background model: `lowModel()` (`S/settings.ts:611-617`) is separate; the greeting and titles use it.

### 1.4 Tools and plugins each default Bot gets

`ctx.plugins.defaultIds()` = manifests with `defaultEnabled`, or `installable` (a connection descriptor, not `pkg:`), or test extras (`S/plugins/registry.ts:278-280`). `idsFor` adds `core`, every `alwaysOn` and `partOfCore` plugin (`registry.ts:283-287`). Tools reach the model through `buildSnapshot` (`S/snapshot.ts:~150-215`): a plugin's tools are listed unless `ToolDef.when` says no (`snapshot.ts:170`); tools not in the plugin's `hot` list are deferred behind tool search once the count passes 15 (`snapshot.ts:14, 187-191`).

Default-on, per manifest `defaultEnabled: true` unless stated (all `S/plugins/<id>/index.ts`):
- Core and chat plumbing: `core` (:46), `agents` (:115, partOfCore), `memory` (:131, partOfCore), `web` (:72, partOfCore), `files` (:40, partOfCore), `docs` (:51, partOfCore), `canvas` (:36, partOfCore), `genui` (:17, partOfCore), `routines` (:46, partOfCore), `retrieval` (:169), `notify` (:49), `recovery` (:101, alwaysOn), `ownerprofile` (:42), `selfimprove` (:122), `favicon` (:24), `python` (:18), `mac` (:19), `boathouse-browser` (:37).
- `code` (:138, partOfCore): the Code mode `execute` sandbox. Not coding sessions. `callable()` at `S/plugins/code/index.ts:17-30`.
- Coding family, all `defaultEnabled: true`: `claude-code` (`S/plugins/claude-code/index.ts:98`), `codex-cli` (`:49`), `grok-cli` (`:50`), `cursor-cli` (`:51`), `acp-engine` (`:57`, hidden), `code-mcp` (`:178`, hidden). `cursor-engine` is off (`cursor-engine/index.ts:44`).
- `alwaysOn` extras: `ambition`, `bookmarks`, `botthreads`, `chatprefs`, `crew`, `ctxtree`, `handoff`, `insight`, `missions`, `proactive`, `steerplan`, `workflows`.
- Off by default: `computer` (`computer/index.ts:83`), `pulls` (`pulls/index.ts:8`), `issues` (`issues/index.ts:12`), `watches` (`watches/index.ts:22`), `botcomputer` (`botcomputer/index.ts:30`), `sourcecontrol` (hidden), `onboarding`, `cursor-engine`.
- Installed accounts and apps with a connection descriptor (Google and the like) are on for every Bot once installed (`registry.ts:160-175`).

The coding tools the default Bot is offered (plugin `claude-code`, `tools: codeTools` at `claude-code/index.ts:89`, `hot: []`, so deferred): `code` (`S/plugins/claude-code/tools.ts:289`), `code_control` (`:484`), `code_terminal` (`:504`), `terminal_read` (`:515`), `code_status` (`:533`), `code_pr` (`:571`, built in `prtools.ts:28`, actions `list, read, diff, threads, comment, reply, resolve, review, create, update, merge, ci_logs, ci_rerun, link, unlink, watch` at `prtools.ts:12`), `request_link_machine` (`:572`, `linkmachine.ts:20`). None has a `when`. They are `parentOnly` (not offered to child workers). The `worktree_list`, `worktree_status`, `worktree_handoff`, `list_projects` and `html_render` tools (`wttools.ts:19-23`, `sessiontools.ts:17-18`) live inside coding sessions' own MCP, not in the Bot chat.

### 1.5 Folder or repo asked for?

- Not in onboarding (section 1.1) and not on first launch. A folder is first asked when a coding session starts:
  - From chat: the Bot calls `code start`; an unapproved folder produces a `claude-code.allow_repo` card (`S/plugins/claude-code/index.ts:~108`, `allowrepo.ts`; GUIDE line 3: "A new folder gets an Allow card in the chat").
  - From the owner: the Start-coding box in the Coding pane (section 2.2) asks for a project, or "New session without a project" (scratch). Server: `POST /api/claude-code/sessions` (`S/plugins/claude-code/ownerstart.ts:119-166`): "Pick a folder to work in." when none and not scratch (line 134-ish).
  - Dropping an OS folder on the sidebar adds it as a project and opens the start box (`R/lib/sidebarFolderDrop.ts:9-30`), always on, on the sidebar `<nav>` (`R/components/Sidebar.tsx:515`).
- There is no default working folder for a chat Bot. Scratch folders exist for coding sessions only (`S/plugins/claude-code/routes.scratch.ts`, `scratch.ts`).

### 1.6 What opens on first launch, ⌘T and ⌘N and New Bot

- First launch: the app `view` starts as `'chat'` (`R/context.tsx:232`), selecting the stored Bot or the first (`context.tsx:224`). `Onboarding` overlays it (`App.tsx:157`; shown when `api.onboarding().show`, `Onboarding.tsx:34`). The Stage starts hidden (`R/lib/stage.ts:62`, `shown: false`) and the chat fills the window. After finish: `navigate('chat:<main id>')` (`Onboarding.tsx:44`).
- ⌘T and ⌘N do the same thing: `context.tsx:511-518`: "⌘T and ⌘N: the New tab". Both emit `new-tab` (switching to the chat view first); `Stage.tsx:102` handles it with `openNewTab(ownerBotId)` (`R/lib/newTab.ts:6-12`), which opens or focuses one `newtab` item per Bot. The keybinding labels agree: `new` = "New tab", `thread` = "New tab (second key)" (`D/shared/keybindings.ts:100,102`). The macOS menu names ⌘N "New Chat" (`D/main/appMenu.ts:57`), which is a misnomer in the menu only.
- The New tab page (`R/components/NewTabPage.tsx`, kind `newtab`, `NewTabTab.tsx:13-49`): a field, favorites, Library, then a Computer group. Its rows come from `tabModel` (`R/lib/openBox.ts`). Coding rows: "Start a coding task…" (`openBox.ts:96`, id `newcode`, in the Open actions at `:161`) and "Start coding session" (`:100`, id `startcode`, group Computer), both only when `coding` is true (`NewTabPage.tsx:118-119`: the desktop `coding` plugin is on and the owner is a Bot, not a crew). A Terminal row appears when `claude-code` is enabled (`NewTabPage.tsx:120`). Slash shortcuts `/c`, `/code`, `/coding` start the coding row (`openBox.ts:211-212`). Picking a coding row runs `requestCodeComposer` (`R/lib/bus.ts:51`), which opens the Coding pane and focuses its start box (`NewTabTab.tsx:40`).
- ⌘N > new is a New tab. "New Bot" is a different action: the rail + button (`Sidebar.tsx:~516`, glass head `setEditor({})`), ⌘K "New bot" (`R/lib/useCommands.ts:52, 103`), which opens `BotEditor` with the three templates (`BotEditor.tsx:371`).
- Coding start chord: `code: 'Mod+Shift+C'` (`D/shared/appChords.ts:7`) is handled at `R/components/Stage.tsx:304` (needs `codeOn`, a Bot owner, no crew): `requestCodeComposer`.

## 2. What a "coding tab" is

### 2.1 Type and data model

- Tab kind `code`, registered in `R/plugins/claude-code/tab/kind.tsx:40-44` (`codeKinds`, added at `R/components/tabKinds.tsx:98`). `StageItem` (`R/lib/stage.ts:20-40`): `{ id, kind, botId, ref, title, hint?, dirty?, item?, opener?, preview? }`. For `code`, `ref` is the session id; a `term:<id>` ref is a bare coding terminal (`kind.tsx:20-21, 37`).
- Companion kinds in the same file:
  - `codeview`: Diff, Files, Pull request, Terminal beside the transcript (`kind.tsx:43`, views registered in `R/plugins/claude-code/tab/views.tsx:14-20`; ref carries the session id, `R/lib/codeNote.ts` `codeviewSession`).
  - `terminal`: an owner shell tab (`kind.tsx:42`, `TerminalTab.tsx`).
- Server record: `CodeSession` (`PR/index.ts:3473-~3600`), stored as `Rec` in the `claude_code_sessions` collection (`S/plugins/claude-code/store.ts:15`, collections list `claude-code/index.ts:~100`). Relevant fields: `agentId` (the home Bot), `repoId`, `cwd`, `machineId`, `branch`, `vcs` (`'none'` = not a git folder), `engine`, `model`, `state`, `phase`, `result.pr`, `linkedPrs`, `linkedIssues`, `ship` (PR or branch mode), `source`/`origin`, `bots`, `startMode`.
- A project is a `CodeRepo` (`PR/index.ts:3262-3284`): `{ id, path, label, base, vcs?, permissionMode, worktreeDir, forge, trusted, cleanup, folders, ... }`. Settings and the New tab call these "projects".

### 2.2 How it is created

- Owner path: the Coding pane (`Stage` item kind `pane`, ref `Sessions`, labelled "Coding": `R/lib/stage.ts:492-494`) renders `SessionsPanel` (`R/components/StagePanels.tsx:69`), which contains the start box `NewTabCoding` (`R/components/NewTabCoding.tsx`, `SessionsPanel.tsx:371`). Send calls `codeApi.start` (`NewTabCoding.tsx:~380`) which POSTs `/api/claude-code/sessions` (`ownerstart.ts:119`). The server creates the session with `agentId: ctx.agents.ensureMain().id`, `source: 'user'`, `origin: 'user'`, `bots: []` (`ownerstart.ts:137, 155`), so the main Bot hosts approvals for owner-started sessions. The renderer then opens a `code` tab (`onStarted(item)`).
- Bot path: the Bot calls the `code` tool (`tools.ts:289`) with `action: start`, which creates a session with `origin: 'agent'` and posts a `claude-code.session` card in the chat (`widgets.tsx`).
- Other starts: routines with a code target (`R/plugins/routines/CodeTarget.tsx`), `/clear` priming the start box (`NewTabCoding.tsx primeStartBox`), "Check out pull request…" at start (`ownerstart.ts:148-153`, `PrCheckout`), the forks and moves in Details.
- Workspace default: a new worktree (`ProjectDefaults.tsx:16` options "New worktree" / "Current checkout"), unless the folder is not a git tree (`vcs: 'none'`), which "works in place, no branches, worktrees or pull requests" (`PR/index.ts:3262`, `CodeSession.vcs` comment).

### 2.3 Relation to Claude Code, Codex, worktrees, projects

- Engines: `CODE_ENGINES = ['claude-code','codex','cursor-cli','grok','acp','cursor']` (`PR/index.ts:105`); each is a plugin (`claude-code`, `codex-cli`, `grok-cli`, `cursor-cli`, `acp-engine`, `cursor-engine`). One `code` tab = one session on one engine; `CodeSession.engine` missing = Claude Code. The tab icon is the engine's logo (`kind.tsx:25-29`).
- Worktrees: a session by default gets its own git worktree and branch (`S/plugins/claude-code/runner.ts create`, `wtsafe.ts` locks it, `wtcleanup.ts` cleans it; Settings `coding.worktree-*` at `R/plugins/claude-code/WorktreeSettings.tsx:82-155`). The repo's `base` branch and `forge` come from the project record.
- Ship contract: the first turn gets branch and pull-request instructions appended by the server (`S/plugins/claude-code/ship.ts:23 contractFor`, comment at `store.ts:15` `contractSent`). That text goes to the coding worker only.
- Hosting Bot: every session has `agentId` (the home Bot) and optional participant `bots`. A Bot sees only sessions it can see (`control.ts visibleTo`).

### 2.4 Every tab kind (22)

All are registered through `registerTabKind` (`R/lib/tabKinds.ts:42`); no other registration path exists (grep). Kinds in `R/components/tabKinds.tsx` unless noted.

| Kind | Line | What it is |
|---|---|---|
| `history` | 85 | old chat thread, read only |
| `canvas` | 86 | a Bot's canvas |
| `file` | 101 | Library file review/edit |
| `code` | `plugins/claude-code/tab/kind.tsx:41` | coding session tab (or `term:` terminal) |
| `terminal` | `kind.tsx:42` | owner shell tab |
| `codeview` | `kind.tsx:43` | Diff, Files, Terminal, Pull request beside a session |
| `computer` | 99 | a Bot's screen |
| `subagent` | 100 | a running subagent |
| `newtab` | 102 | the New tab page |
| `preview` | 103 | file or URL preview |
| `dlview` | 104 | one download |
| `downloads` | 105 | Downloads page |
| `web` | 106 | the owner's browser page |
| `botweb` | 117 | a page a Bot is driving |
| `browser` | 119 | a Bot's browser view |
| `viewer` | 120 | viewer item |
| `pane` | 122 | panels Details, Library, Meetings, Computer, Context, Sessions ("Coding") |
| `workflow` | `plugins/workflows/WorkflowTab.tsx:48` | workflow run |
| `device` | `plugins/devicepanel/DeviceTab.tsx:145` | simulator |
| `pulls` | `plugins/pulls/PullsTab.tsx:152` | Pull requests page |
| `issues` | `plugins/issues/IssuesTab.tsx:110` | Issues list |
| `issue` | `plugins/issues/IssuesTab.tsx:119` | one issue |

### 2.5 How a Bot chat, a browser tab and a terminal tab differ

- Bot chat: not a Stage item. "The chat is never an item: it is always present" (`R/lib/stage.ts:10`). It is the Bot's one live conversation (`R/lib/threads.ts:5`), shown by `Chat.tsx`. It has no git UI: I searched `Composer.tsx`, `ComposerMode.tsx` and `ComposerBanners.tsx` for branch, worktree, pull and repo terms and found none. Its coding hooks are tool calls, the `claude-code.session` card, PR links in text and the `#`-less composer.
- Browser tab: `web` (the owner's page, `WebTab`), `botweb` (a page a Bot drives), `browser` (a Bot's browser). `BOUND` kinds that never move: `browser, botweb, pane, computer` (`stage.ts:62-64`). No repo, no session id.
- Terminal tab: `terminal` kind (an owner shell, the New tab "Terminal" row, `NewTabTab.tsx:27`), the `term:` form of `code`, and the Terminal view inside a coding tab. Not tied to a Bot's chat; the server side is `S/plugins/claude-code/term.ts`, `termroutes.ts`, `shell.ts`.
- Coding tab: the only kind that has a git branch, a worktree, a PR state, linked issues and approvals of its own (all in section 3).

## 3. Every pull-request surface

Legend for "where": CT = coding tab (kind `code` or `codeview`), BC = Bot chat, ALL = every window/Bot. "Gate" is what the code checks today. "Nothing" means no check beyond the surface existing.

### 3.1 Desktop UI inside the coding tab

| Surface | file:line | Where | Gate today |
|---|---|---|---|
| Header PR chip with state and "watch" eye | `R/plugins/claude-code/tab/PrChip.tsx:10-22`, used `CodeSessionTab.tsx:450` | CT | `s.vcs !== 'none'`; renders nothing when no PR (`PrChip.tsx:14`) |
| Header "Diff" and "Files" buttons | `CodeSessionTab.tsx:438, 457` (`views` filter) | CT | Diff needs `vcs !== 'none'` |
| Handoff links | `CodeSessionTab.tsx:460`, `tab/Handoff.tsx` | CT | continuedOn/From, forkedFrom, delegatedBy |
| Details side panel: Version control section (branch combobox, Commit/Push/Create PR split button, Git actions menu, "Check out pull request…" field, Changes row) | `tab/Details.tsx:126-136, 175, 214-239` | CT | `d.branch` present (`showVc`, `Details.tsx:175`); branch picker disabled while live |
| Details: Pull requests section | `Details.tsx:243`, `tab/PullRequests.tsx:10-33` | CT | `showVc` |
| Details: Linked items (issues) | `Details.tsx:244`, `tab/LinkedIssues.tsx` | CT | nothing (always rendered) |
| Details: Workspace section (fork to new worktree, repos, machine) | `Details.tsx:179-205`, `tab/SessionRepos.tsx` | CT | `hasWorkspace`; fork button needs `vcs !== 'none'` (`Details.tsx:191`) |
| Details: Commit sheet | `tab/CommitSheet.tsx`, `Details.tsx:326` | CT | a commit is possible (`gitState`) |
| Pull request view (`codeview`) | `tab/views.tsx:19-20` (id `pr`) | CT | Dev mode (`tab/surfaces.ts:20`, "Turn on Dev mode to see pull requests here") and `vcs !== 'none'`; not in the header buttons (`CodeSessionTab.tsx:438`) |
| Diff view with line comments, review selection | `R/plugins/claude-code/CodeDiff.tsx`, `diffModel.ts`, `tab/ReviewSelection.tsx`, `tab/ReviewChips.tsx`, `tab/reviewComments.ts` | CT | Diff needs `vcs !== 'none'` |
| Panel "+" menu: Files, Diff, Terminal, Subagents, Pull request, Issue, Workflow run, Device | `tab/surfaces.ts:16-24`, `tab/PanelPlus.tsx` | CT | each row's `unavailable()`: Diff and PR need git, PR also Dev mode, Issue/Workflow/Device need the kind registered |
| Composer branch strip (host, workspace, branch) | `tab/Composer.tsx:148, 321` | CT | `stripOn` (width) |
| `#` pull-request picker in the composer | `tab/Composer.tsx:177-182, 329`, `tabApi.prs` | CT | typing `#` |
| Slash commands `/commit`, `/pr`, `/diff`, `/files`, `/review`, plus Claude built-ins `review`, `security-review` | `PR/codeCommands.ts:84-94, 108, 145` | CT and the Start box (`/review` only at start, `:108`) | session engine decides: Codex-style engines get Tabs' own git (`gitCommit`, `gitPr`), others are asked in words (`:88-95`) |
| `gitCommit` and `gitPr` handlers | `tab/gitCommands.ts:34-53`, `Composer.tsx:245-249` | CT | owner press = approval |
| Keys: copy PR link (`Mod+Alt+C`), copy PR number (`Mod+Alt+K`), switch workspace mode (`Mod+Shift+X`), new worktree thread (`Mod+Alt+T`), open in editor (`Mod+Shift+O`), switch branch (`Mod+Alt+B`) | `D/shared/appChords.ts:11`, `R/plugins/claude-code/sessions/SessionKeys.tsx:53-61`, `Stage.tsx:293` | CT | a coding session in front (`SessionKeys.tsx`) |
| Session switcher, "New session" | `tab/SessionSwitcher.tsx:31` | CT | nothing |
| Palette commands: Copy session branch, link a PR from the clipboard, ports | `R/plugins/claude-code/palette.ts:62-90` | CT only when `cur.kind === 'code'` (`palette.ts:44`); "New session in <project>" rows always when `codeApi.config()` answers | plugin on and owner |
| Tab title/tooltip show repo and branch | `tab/tabName.ts`, `kind.tsx:41` | CT | nothing |
| Menu bar: Go > "Coding Actions" (Open in Editor, Copy PR Link, Copy PR Number, Switch Workspace Mode, New Worktree Thread, Previous/Next Provider) | `D/main/appMenu.ts:60, 169` | ALL (menu always lists it; the chords act only in a coding session, `SessionKeys.tsx:53`) | nothing |

### 3.2 Desktop UI outside the coding tab

| Surface | file:line | Where | Gate today |
|---|---|---|---|
| Sidebar footer links "Pull requests" and "Issues" | `R/components/Sidebar.tsx:503-505`, list `R/lib/railFooter.ts:4-8` | ALL (every window, the rail footer) | none. The Issues link needs `tabKindOf('issues')`, which is always registered. The owner can hide each link per computer (`railFooter.ts:12-25`, Settings > Appearance) |
| Pull requests page (kind `pulls`): cross-repo list, saved views, filters, merge, ready, close, reopen, update-branch, revert, auto-merge | `R/plugins/pulls/PullsTab.tsx`, `PrDetail.tsx`, `PrReview.tsx`, `PrStack.tsx`, `PrArtifacts.tsx`, `Badges.tsx`, server `S/plugins/pulls/routes.ts:34-60`, `pulls.ts` | opens beside any Bot's chat (`openItem(... { beside: true })`) | server routes are owner-only (`routes.ts:30-31`) and mounted unconditionally; needs `gh` signed in. The `pulls` plugin is `defaultEnabled: false` (`S/plugins/pulls/index.ts:8`) but that does not hide the link or the page (UNVERIFIED that no route checks `isOff`; I read the first 40 lines of `routes.ts` only) |
| Pull requests launcher in every Bot's Details tab | `R/plugins/pulls/PullsTab.tsx:141-150`, `R/plugins/pulls/index.ts:5-8`, mounted by `<PluginPanels slot="bot-details">` `R/components/StagePanels.tsx:165` | BC (Details pane, `kind: 'pane'`) | desktop plugin `pulls` not in `settings.disabledPlugins` (`R/lib/pluginHost.ts:134-143`, default `[]`, `PR/index.ts:805`). The comment at `pulls/index.ts:4` says "off until the plugin is enabled on a Bot"; the code is app-wide, not per Bot |
| Issues page, issue page, Issues launcher | `R/plugins/issues/IssuesTab.tsx:110,119`, `index.ts`, palette "Open issues" `issues/palette.ts` | same as Pull requests | same |
| PR links in chat text: hover card, open in the Pull requests page, context menu "Link to this session" | `R/components/Markdown.tsx:27, 194`, `R/plugins/pulls/PrLink.tsx:11-60`; coding transcript `tab/PlainMarkdown.tsx:6-20, 41` | BC, CT, any rendered markdown | the URL matches `https://github.com/<o>/<r>/pull/<n>` (`PrLink.tsx:11`); the hover reads `/api/pulls/preview` (`PrLink.tsx:17`) |
| `claude-code.session` chat card: "PR #n", state, checks chip, Open PR / Open diff buttons, Discard | `R/plugins/claude-code/widgets.tsx:42, 60-64, 103`, `cardModel.ts:20-22, 55-58, 93-97, 132-137` | BC (a Bot-started session) | exists only when a session was started |
| Coding sessions list rows: branch, PR text, checks, merged state | `R/plugins/claude-code/sessions/RowLines.tsx:10-19, 43`, `model.ts`, `SessionsPanel.tsx`, `ActiveSessions.tsx` | the Coding pane (BC's Stage) | pane is always openable (`stage.ts:492`) |
| Start box: project, engine, model, workspace (new worktree or current), base branch, "Check out a pull request", clone and publish to GitHub | `R/components/NewTabCoding.tsx` (workspace toggle `:287`), `CcStartOptions.tsx`, `AddProjectDialog.tsx:11-13, 27, 51-52` | Coding pane | `coding` plugin on |
| Settings: Claude Code app page. Sections: Notifications, Row layout, Project defaults, Threads (auto-settle on merge, keep PRs), Session list, Worktrees (branch prefix, worktree location, cleanup, commit style, review guide, branch naming, fast worktree, PR templates), Pull requests (merge method), Outside agents, Repositories (with forges and source tokens), Claude setup | `R/plugins/claude-code/CodeAppView.tsx:24-47`, `WorktreeSettings.tsx:82-155`, `ThreadsSettings.tsx:50-53`, `PullsSettings.tsx:25`, `ReposSettings.tsx:70`, `ForgeStatus.tsx`, `SourceTokens.tsx:50` | Settings > Connections (app page) | `plugin.enabledGlobally` and desktop `coding` enabled (`CodeAppView.tsx:20`) |
| Settings: Issues accounts and places | `R/plugins/issues/settings.tsx:31,51` | Settings | plugin on |
| Settings > Get started: "Coding agents" dialog | `R/pages/SettingsGetStarted.tsx:44-47`, `R/components/onboarding/CodingAgents.tsx` | Settings | nothing |
| Notifications: coding notes (needs you, finished, failed, **merged**), sent as a banner and a phone push, with mode all / needs / off | `S/plugins/claude-code/codenotify.ts:14, 21-23`, `R/plugins/claude-code/NotifySettings.tsx:51` | all Bots' coding sessions | `notifyMode` (default `all`, `codenotify.ts:14`) |
| PR watch: wake the session's Bots on failed checks, new comments or reviews, conflicts, merge-queue drops | `S/plugins/claude-code/prwatch.ts`, `PrChip.tsx:16-20`, `CodeLinkedPr.watch` (`PR/index.ts`) | CT, runs in the background | owner switches it on per PR (default off) |
| Watches (Bot-level): kinds `git, github, url, log, command, schedule`; UI `BotWatches` offers Pull requests, Issues, CI | `S/plugins/watches/tools.ts:6-13`, `R/plugins/watches/BotWatches.tsx:16` | BC | plugin `watches` off by default (`watches/index.ts:22`) |
| Missions: `waitForPr` and `baseRef` (worktree) on a step | `S/plugins/missions/tools.ts:21-23`, `plan.ts:17, 65-67` | missions only | tool `when` only inside a mission (`missions/tools.ts:43-81`); plugin `alwaysOn` |
| Bot computers: `ws_clone`, `ws_pr_open` ("Ask to open a pull request … queued for their approval") | `S/plugins/botcomputer/tools.ts:43-70` | BC, a Bot with that plugin | plugin off by default (`botcomputer/index.ts:30`) |
| Add project: clone a repository, publish to GitHub | `R/components/AddProjectDialog.tsx:11-13` | Coding pane | nothing beyond `coding` |
| Sidebar folder drop (adds a project, opens the start box) | `R/lib/sidebarFolderDrop.ts:9-30`, `Sidebar.tsx:515` | every window | server on this computer |
| Bot editor: Coding engine, Coding model, "Code mode runs on" | `R/components/BotEditor.tsx:503-506` | every Bot's editor (Advanced section) | nothing (not PRs, see section 4) |
| Bot template "Coding" (git worktree wording, plugin `claude-code`) | `R/lib/templates.ts:13-26` | New Bot dialog and ⌘K | nothing |
| Recent/switch: `IssuesTab`, `PanePicker` list kinds | `R/lib/panePicker.ts:24` | any pane | nothing |

### 3.3 iOS app

- Work tab (`.coding`, `App/Nav.swift:15, 34`): `Views/Work/WorkView.swift`. The Work list always shows "Pull requests" (`WorkView.swift:41`, `PullRequestsView.swift`, read only; the screen's own note says it "needs 'Let a paired phone review code' on the Mac", `PullRequestsView.swift:3-5`), "New coding session" (`:46-47`), and session rows with branch (`:223`). A session's menu has "Review changes", "Files", "Open terminal" (`:199-202`) when `s.peer == nil`. Not-a-git-folder note at `:540`.
- Entry points: sidebar menu "New coding session" and "Work in progress" (`Views/Sidebar/SidebarView.swift:200-201`) and the Apps grid tile `coding` (`SidebarView.swift:343-347, 384`). No gate seen around them (UNVERIFIED beyond lines 194-201 and 338-350).
- Kit: `ios/BoathouseKit/Sources/BoathouseKit/PullRequests.swift`, `CodeReview.swift`, `WidgetCards.swift`; the claude-code plugin declares `client: { ios: 'bespoke' }` (`claude-code/index.ts:~92`).
- Server read gate for the phone: `ownerOrReviewPhone` (`S/plugins/pulls/routes.ts:2, 31-32`, `claude-code/ownerphone.ts`).

### 3.4 Agent side

Tools (names and where they are offered):
- `code`: start, message, finish, end/stop, join, import (`S/plugins/claude-code/tools.ts:289-300`). `parentOnly`, gated as outbound when the turn is tainted (`:292-294`). Default Bot: yes, deferred.
- `code_status`, `code_control`, `code_terminal`, `terminal_read` (`tools.ts:484, 504, 515, 533`).
- `code_pr`: list, read, diff, threads, comment, reply, resolve, review, create, update, merge, ci_logs, ci_rerun, link, unlink, watch (`prtools.ts:12, 28-40`). Writes use `WRITES_SURFACE` (`prtools.ts:30`).
- `request_link_machine` (`linkmachine.ts:20`).
- Issues tools (plugin `issues`, `S/plugins/issues/index.ts:11`): `issueTools`, with `create_issue`, `comment_on_issue`, `set_issue_state` outbound, `list_issues`, `read_issue`, `list_thread_issues` untrusted. Default off.
- Watches tools (`S/plugins/watches/tools.ts`), mission tools (`missions/tools.ts`), Bot-computer tools `ws_clone`, `ws_pr_open` (`botcomputer/tools.ts:43-70`): default off or mission-scoped (above).
- Inside a coding session (not the Bot chat): its own MCP with `worktree_list`, `worktree_status`, `worktree_handoff` (`claude-code/wttools.ts:19-23`), `list_projects`, `html_render`, `device_*` (`sessiontools.ts:16-26`), and the gh-backed PR tools the worker may use. The ship contract for the worker is `ship.ts:23`.

Prompt text:
- Base prompt, all Bots: `S/prompt.ts:11` (hosts: "Never use it for a coding CLI"), `:25` ("Claude Code is only for real multi-file coding in a repo"), `:34` (ladder rung 7: "Delegate real multi-file coding in a repo to a coding session (code), or long work to a worker (task)"), `:52` ("a force push" among the stop-and-ask cases). The same text is in the no-box variant (`prompt.ts:59-63` only strips box lines; rung 7 is renumbered at `:63`).
- Persona guide, any Bot with a claude-code tool in the turn: `GUIDE` (`claude-code/index.ts:49-56`), added by `snapshot.ts:290-293`.
- Context block: `context: (ctx, a, has) => has('code') ? codeContext(...)` (`claude-code/index.ts:102`), text from `S/plugins/claude-code/repos.ts:246-253`: "Repos for code start: …", computers, "Running now: …"; empty (no block) when no repo and no live session, so a fresh install adds nothing here. The `ORCHESTRATE` paragraph (`index.ts:48`) rides with it.
- Tool descriptions: `code` and `code_pr` descriptions are long and name GitHub, GitLab, Azure DevOps, Forgejo (`tools.ts:290`, `prtools.ts:31`). They reach the model whenever the tool is listed or found through tool search.
- Greeting: `proactive/greet.ts:17-18` lists active app names including "Claude Code", "Codex" and the like.

Slash commands and skills:
- Chat slash commands for the Bot chat: none are git related (not found). Coding-session slash commands are in section 3.1 (`PR/codeCommands.ts`).
- Skills: the repo ships four built-in skills (`ensureBuiltin` callers: `core/shortcutsskill.ts:25`, `core/appskill.ts:17`, `core/guide.ts:15`, `workflows/skill.ts:15`). I found no PR, git or review skill. UNVERIFIED: the text of `docs/guide/BOATHOUSE.md` (the `boathouse-guide` skill body) was not read; a grep of `S/plugins/core` for "pull request", "worktree" found nothing.
- Project skills and MCP per project: `R/plugins/claude-code/ProjectDefaults.tsx:122-131` (`coding.project-skills`, `coding.project-mcp`), coding only.

## 4. Coding-only behaviour that leaks into general chats (beyond PRs)

1. Base prompt wording: `S/prompt.ts:11, 25, 34` (coding session as rung 7 of the ladder, "Claude Code is only for real multi-file coding in a repo"). It is in core, and says "code" to a Bot that may have no coding tool. The prompt rule in CLAUDE.md forbids adding feature text to `prompt.ts`, so this text is old core text, not a precedent for new text.
2. claude-code `guide` in every default Bot's persona (`claude-code/index.ts:49-56`, `snapshot.ts:293`). Its first sentence says "the owner never starts one by hand", which is wrong for the Coding pane (section 2.2).
3. Seven coding tools in the default Bot's tool list (section 1.4), each carrying a long multi-forge description (`tools.ts:290`, `prtools.ts:31`). Deferred, but listed by tool search.
4. Coding family defaulted on for every Bot: `claude-code`, `codex-cli`, `grok-cli`, `cursor-cli`, `acp-engine`, `code-mcp` (section 1.4). The greeting names them (`greet.ts:17`). Template Bots "Inbox" and "Research" opt out of `claude-code` by listing plugins explicitly (`templates.ts:28-52`); a Bot made with no `plugins` field gets all of them (`agents.ts:71`).
5. The New tab page, every Bot, every window: "Start a coding task…" (`openBox.ts:96,161`), "Start coding session" (`:100`), a Terminal row when `claude-code` is on (`NewTabPage.tsx:120`), the `/c` shortcut (`openBox.ts:211`). The same page is what ⌘T and ⌘N open (`context.tsx:511-518`).
6. The Coding pane (`PANEL_NAMES` includes `Sessions`, `R/lib/stage.ts:492-494`), the ⌘⇧C chord (`appChords.ts:7`, `Stage.tsx:304`), the palette rows "New session in <project>" and "New session without a project" (`claude-code/palette.ts:36-43`) and the sidebar folder drop (`sidebarFolderDrop.ts`). The Coding pane's session list sits in the Computer pane too (`StagePanels.tsx:250`, `<CodingSessions>`), so the "Computer" tab of a chat Bot shows "No computer or coding sessions yet." (`:253`).
7. Bot editor: Coding engine, Coding model, "Code mode runs on" in every Bot's form (`BotEditor.tsx:503-506`), and the "Coding" template button in the New Bot dialog (`:371`, `templates.ts:13`).
8. A default working folder: none for chat. The nearest are the scratch folder for coding sessions (`routes.scratch.ts`) and the project root default `DEFAULT_PROJECTS_ROOT` for clones (`claude-code/addproject.ts`, imported at `tools.ts:~20`). The Code mode sandbox (`execute`) runs in a sandbox, not a user folder (`code/sandbox.ts`, `code/host.ts`).
9. Git tools offered to every Bot as host tools: none found beyond `code_pr`. The base prompt tells Bots to use `host_*` and `box_*` shells (`prompt.ts:10-11`), which can run `git`, but that is a shell, not a surface. `S/plugins/activity/narrator.ts:49` labels `git status` as "Checking git" in the status line (general text).
10. Approvals: the gate's destructive list covers git operations for any Bot's shell (`S/destructive.ts`, `S/plugins/botcomputer/policy.ts`); prompt line 52 names "a force push". Not read in detail (UNVERIFIED).
11. Terminal: the owner terminal is open outside Dev mode (`tab/index.ts` comment, `views.tsx:15`, DECISIONS.md "Terminal-dependent features … work outside Dev mode"), and "Terminal" is a New-tab row for every Bot (`NewTabPage.tsx:120`).
12. Settings text: "Your Bot starts Claude Code sessions from chat." (`CodeAppView.tsx:29-33`), in the Connections app page. Wizard step 4 can list the Claude Code app card and its connect button (`ConnectApps.tsx` via `connectableApps`, `appsList.ts:4-5`; the card exists when the coding plugins report a connect descriptor, UNVERIFIED which ones do).
13. Missions (alwaysOn) accept worktree and PR fields in the plan schema (`missions/tools.ts:21-23`); the tools appear only inside a mission (`when`).

## 5. Existing generic hooks a gate could use

Rule from CLAUDE.md: plugins first; no feature code or names in `loop.ts`, `http.ts`, `db.ts`, `prompt.ts` or `snapshot.ts`; add a generic hook first if one is missing.

### 5.1 Server

| Hook | Where | Fit |
|---|---|---|
| Per-Bot plugin list `agent.plugins`, cleaned by `Agents.cleanPlugins`; `idsFor`, `activeFor` | `S/agents.ts:71, 119`, `S/plugins/registry.ts:283-300` | The existing way a Bot "has" coding: drop `claude-code` (and the other engines) from a Bot's list and every coding tool, guide and context block disappears for it, because `snapshot.ts` iterates `activeFor(agent)` and `guides` need an owning tool (`snapshot.ts:290-293`). Template Bots already do this (`templates.ts:28-52`). |
| `defaultEnabled`, `partOfCore`, `alwaysOn`, `hidden`, `suggestable`, `listed` on the manifest | `S/plugins/types.ts:43-65`, `registry.ts:68-69, 278-280` | `defaultEnabled` decides what a new Bot gets. Changing it on the engine plugins changes the default list. Side effects to read first: `syncInstalled` treats a Bot whose list equals the default set as "untouched" (`registry.ts:168-172`), and `installed-default.test.ts` pins that behaviour. UNVERIFIED which tests pin the default set beyond the ones I opened. |
| `ToolDef.when(ctx, agent, session)` and `whenNot` | `S/tools/types.ts:133-135`, applied at `S/snapshot.ts:170`, also `loop.ts:1991` and `plugins/code/index.ts:26` | Per-tool offer gate with the Bot and the chat session. Missions already uses it (`missions/tools.ts:43-81`). `code` and `code_pr` have none. A gate by "does this Bot have a project or a live session" can live in the claude-code plugin. |
| `PluginManifest.context(ctx, agent, has, thread)` returning `undefined` for no block | `S/plugins/types.ts:~115`, used by claude-code `index.ts:102` | Already empty when there is no repo. `guide` (`types.ts:114`) is unconditional text when the plugin owns a turn tool; it has no `when`. A gate for guide text would be a new generic hook, or moving the text into `context` (which can return undefined). |
| `PluginManifest.denyTool(ctx, t, def)` | `types.ts:~145` | Can refuse a tool call by Bot or chat. Refusal text only; the tool stays listed. |
| `PluginManifest.turnAgent(ctx, agent, sessionId)` | `types.ts:~150` | Adjusts the Bot per chat before a turn (per-chat plugin list is possible). |
| `onAgentCreate(ctx, agent, input)` and `onOnboardingComplete(ctx)` | `types.ts:257-265`, used by `proactive/index.ts:152-153`, `botcomputer/index.ts:57` | Run once per new Bot and once at the end of the wizard. Could set a plugin list or a preset on creation. |
| `Agents.defaultPlugins` | `S/agents.ts:40`, wired `S/ctx.ts:132` | The one place the default list is computed. A plugin cannot change it except through `defaultEnabled`/`extraDefaults` (`registry.ts:276-279`, a test seam). |
| `forProvider(provider, ctx, agent)` on the manifest | `types.ts:52`, used by `computer/index.ts:78` | Per-provider tool lists. Not a surface or tab-kind hook. |
| `capabilities`, `risk`, `outbound`, `untrusted` | `types.ts:192-210` | Approval classification, not offer gating. |
| Surface classes `WRITES_SURFACE`, `OUTBOUND_SURFACE` | `types.ts:383-385` | Approval modes per surface (`SURFACES` in protocol). Not a "tab kind" concept. |
| Plugin `jobs`, `migrate`, `start`, `enable`/`disable` | `types.ts:117-125, 183` | Boot-time migration could rewrite stored Bot lists; precedent `cutcoding.test.ts` ("boot strips the coding plugin and the shipped coding skill from a Bot"). |

There is no server-side notion of "tab kind" or "surface" for chat turns: `Target`/`ToolCtx` carry the Bot, the session and the source (`Initiator`), not which window or tab the owner is looking at. `session` in `when` is the model session of the turn.

### 5.2 Desktop renderer

| Hook | Where | Fit |
|---|---|---|
| `registerTabKind` (+ `TabKind.component/title/icon/canClose/onClose`) | `R/lib/tabKinds.ts:42` | Kind registry. No `when`/`available` field, so a kind cannot hide itself; callers check `tabKindOf(kind)` (e.g. the Issues footer link, `Sidebar.tsx:505`). |
| Desktop plugin `DesktopPlugin { id, requires, screens, settings, more, ... }` and `enabledDesktopIds` | `R/lib/pluginHost.ts:134-143, 155-175` | App-wide gate: the `coding` desktop plugin is on while both `claude-code` and `code` are not in `disabledPlugins` (`pluginHost.ts:134-143`); read by `useDesktopPlugins().enabled.includes('coding')` (`Stage.tsx:231`, `NewTabPage.tsx:118`). `screens` with `slot` 'bot-details' mount panels in a Bot's Details (`StagePanels.tsx:165`, `PluginSurfaces.tsx:25-31`). Not per Bot. |
| `registerPanelSurface` (`PanelSurface.unavailable(env)`) | `tab/surfaces.ts:10-13` | Per-row availability with a reason; the "+" menu of a coding tab (already scoped to that tab). |
| `registerSecondaryView`, `registerComposerAction` | `tab/index.ts` | Extension points of the coding tab only. Already scoped. |
| `PaletteAction` via `paletteActions()` per plugin | `R/lib/pluginActions.ts`, `claude-code/palette.ts:36-90`, `issues/palette.ts` | ⌘K rows with `env` (agent, toast); `claude-code`'s rows branch on `currentItem(stageGet()).kind === 'code'` (`palette.ts:44`), a tab-kind context check done by hand. |
| Footer links list | `R/lib/railFooter.ts:4-8`, `Sidebar.tsx:501-507` | A static list in core files; not a registry. |
| Per-Bot plugin check in the renderer | only `owner.plugins.includes('computer')` at `NewTabPage.tsx:81` and `OpenBox.tsx:69`; `Agent.plugins` is in the DTO | No shared helper; a gate by Bot would be a new generic helper. |
| `useStage()`/`currentItem(stage)` | `R/lib/stage.ts` | Lets a component read the front tab's kind (used by `menuState.ts:11`, `palette.ts:44`, `SessionKeys.tsx`). |
| Menu state to main (`closeTarget`, `hasThread`) | `R/lib/menuState.ts:8-15`, `D/main/appMenu.ts` | The macOS menu already has state-driven items for browser tabs and threads; the "Coding Actions" submenu is not state-driven (`appMenu.ts:169`). |

### 5.3 What the code does not offer today

- No Bot-level "kind" or profile (general vs coding) in `Agent`; only `badge: 'code'`, `role`, `codingEngine`, `plugins`.
- No `when` on `guide`, on a tab kind, on a palette group, on a footer link or on a menu item.
- No server hook that sees "which tab kind is in front". Coding surfaces get their scope from the session id they live under (`code` tab, `codeview`).
- The pulls/issues surfaces are hung on the Bot (`bot-details` slot, sidebar footer), not on a session.

## 6. Conflicts, open points and owner-decision facts

- DECISIONS.md "PARITY-BACKLOG section 4 (owner questions)" item 2: "build the Tabs-native PR list, PR review and Issues surfaces" (2026-12-19). Those were built as the `pulls` and `issues` plugins with a sidebar footer link and a Bot Details launcher. The 2026-12-20 line puts PRs "only in coding tabs". The code facts that decide the move: the PR list and detail have no session context (they are cross-repo, `listPrs`), their links open from chat text (`PrLink`) and from the sidebar, and an iOS row exists (`WorkView.swift:41`).
- DECISIONS.md "Terminal-dependent features … work outside Dev mode": the Terminal row on the New tab (section 4 item 11) follows that decision.
- DECISIONS.md 2026-12-20 item 6: "The 2026-11-28 cut of pasted API-key providers stands" and MA-1 only fixes read-time model choice. MA-1 does not change onboarding step count, the Bot, its plugins or prompts. A general-purpose default and MA-1 touch different files, except `S/plugins/onboarding/index.ts` and `R/components/onboarding/Connect.tsx`, which both could be edited for step changes: expect a merge conflict in `Connect.tsx` and `onboarding/index.ts` if the general-purpose work edits them before MA-1 lands.
- Wording that already contradicts the code: claude-code `GUIDE` says "the owner never starts one by hand" (`index.ts:50`) while the Coding pane and ⌘⇧C start sessions by hand.
- Wording that already contradicts the code: `pulls/index.ts:4` says "Off until the plugin is enabled on a Bot" while the desktop gate is app-wide (`pluginHost.ts:141-143`) and the footer link ignores plugin state (`Sidebar.tsx:503`).
- The `Chat.tsx:247` comment mentions starter cards that I found no component for.
- `MeetBot.tsx:11-12` says the Bot "greets the owner" in its chat; the greeting is written server side by `proactive/greet.ts` after `onOnboardingComplete`, and falls back to a template.
- Tests that probably pin today's defaults and would change: `S/agents-default.test.ts`, `S/plugins/installed-default.test.ts`, `S/plugins/cutcoding.test.ts`, `S/plugins/cutengines.test.ts`, `S/plugins/corefold.test.ts`, `R` onboarding tests (`D/test/connectRoutes.test.ts` in ma-1), `claude-code/parity.test.ts`. I opened the first three only for their first lines; the rest are UNVERIFIED.

## 7. File index (everything cited, grouped)

- Onboarding: `PR/index.ts:66-70`; `S/plugins/onboarding/{index,models,state}.ts`; `R/components/onboarding/{Onboarding,Welcome,Connect,connectLogic,BringBrowser,ConnectApps,appsList,MeetBot,faces,CodingAgents,steps}.ts(x)`; `R/pages/SettingsGetStarted.tsx`; `R/App.tsx:157`.
- Default Bot and prompt: `S/agents.ts:48-86`; `S/ctx.ts:132, 180`; `S/prompt.ts`; `S/snapshot.ts:150-300`; `S/plugins/proactive/{index,greet}.ts`; `S/settings.ts:593-617`; `S/providers/router.ts:18-56`; `PR/index.ts:48, 684`; `R/lib/templates.ts`.
- Plugins and defaults: `S/plugins/registry.ts:68-69, 160-175, 276-300`; `S/plugins/builtin.ts:87`; manifests listed in section 1.4.
- Tabs and Stage: `R/lib/{tabKinds.ts,stage.ts,newTab.ts,openBox.ts,bus.ts,browserTabs.ts,pluginHost.ts,railFooter.ts,sidebarFolderDrop.ts}`; `R/components/{tabKinds.tsx,Stage.tsx,StagePanels.tsx,NewTabPage.tsx,NewTabTab.tsx,NewTabCoding.tsx,Sidebar.tsx,BotEditor.tsx,PluginSurfaces.tsx,Markdown.tsx}`; `R/context.tsx:224-232, 492-520`; `D/shared/{appChords,keybindings}.ts`; `D/main/appMenu.ts`.
- Coding tab: `R/plugins/claude-code/tab/{kind.tsx,views.tsx,surfaces.ts,index.ts,CodeSessionTab.tsx,PrChip.tsx,PullRequests.tsx,Details.tsx,Composer.tsx,gitCommands.ts,LinkedIssues.tsx,SessionRepos.tsx}`; `R/plugins/claude-code/{palette.ts,widgets.tsx,cardModel.ts,CodeAppView.tsx,sessions/*,WorktreeSettings.tsx,ThreadsSettings.tsx,ReposSettings.tsx}`; `PR/{codeCommands.ts,index.ts:3262-3560}`.
- Pull requests and issues: `R/plugins/pulls/*`, `R/plugins/issues/*`, `S/plugins/pulls/{index,routes}.ts`, `S/plugins/issues/index.ts`.
- Server coding plugin: `S/plugins/claude-code/{index,tools,prtools,ownerstart,repos,codenotify,ship,store,wttools,sessiontools,linkmachine}.ts`; other engines' `index.ts`.
- Other: `S/plugins/{watches,missions,botcomputer}/`; `ios/Boathouse/Views/{Work,Sidebar}/*.swift`.
- Design inputs read: `audit-1219/design/model-agnostic.md` (MA-1 to MA-6), `audit-1219/DECISIONS.md`, `wt.noindex/ma-1` commit 2a38a056b.
