# General purpose by default: design (2026-12-20)

P = /Users/natejly/Desktop/personal-agent. CODE = P/wt.noindex/int-base-1220 (origin/build f1961cda9), read only. `S/` = packages/server/src, `R/` = packages/desktop/src/renderer/src, `D/` = packages/desktop/src, `PR/` = packages/protocol/src.
Inputs: audit P/audit-1219/design/gp-1220/1-today.md (lines re-checked against CODE where this file cites them; "audit line" means not re-checked, and the package must re-check it first), CODE's CLAUDE.md, DECISIONS.md, model-agnostic.md, PACKAGES-R1.md.
Owner request, 2026-12-20: "also by default this should be a general purpose agent put pr's only in coding tabs plz".
Method: read only. Nothing was built or run. Anything I could not confirm is marked UNVERIFIED and becomes the first task of the package that relies on it.

## 1. The principle and the rules that follow

Tabs is a general-purpose agent by default: chat, research, browsing, its computer. Coding is a place you go to, not something that follows you around.

1. A **coding tab** is a Stage item whose kind belongs to the coding scope: `code`, `codeview`, the Coding pane, and the pages that exist to serve them (`pulls`, `issues`, `issue`). Everything else is not a coding tab, including every Bot chat.
2. Pull-request surfaces (chips, PR views, PR lists, PR keys, PR menu items, PR links, PR tools) exist only in coding tabs. A general window shows no PR surface, with one exception: the `claude-code.session` chat card of a session that exists (its PR chip, "PR #n" and Open PR), because it is the door to that tab.
3. The coding tools (`code`, `code_status`, `code_control`, `code_terminal`, `terminal_read`, `code_pr`, `request_link_machine`), their guide text and context block, and the coding lines of the base prompt reach a Bot only when that Bot has coding on. A fresh Bot does not.
4. Nothing is deleted or rewritten. Existing Bots keep their stored plugin lists, existing threads and sessions keep working. Only placement and defaults change, and only for new Bots and new views.
5. Coding stays one step away, never hidden: the Coding pane, ⌘⇧C, ⌘K "Start a coding session…", Settings > Get started, dropping a folder on the sidebar, and the "Coding" Bot template.
6. Gates use generic hooks, not feature names in core. A new hook is its own commit.
7. Coding is "in use" once the owner has a project, a session, or a Bot with coding on. Quiet entry points (New tab rows, iOS rows) appear only then. The explicit ones in rule 5 always work.

## 2. The default experience after the change

### 2.1 First launch (fresh data root)
- Onboarding is unchanged: five steps, no coding word in any of them (audit 1.1). One check is added (GP-6): step 4's app list must not list a coding app card as a connectable app.
- The first Bot, "Tabby", is created by `ensureMain()` (S/agents.ts:48-53) through `Agents.create`, which takes `ctx.plugins.defaultIds()` (agents.ts:71). After GP-2 that list holds the general set (memory, web, files, docs, canvas, routines, retrieval, google and other connected apps, the Code-mode sandbox `code`, and so on) and not the coding family (`claude-code`, `codex-cli`, `grok-cli`, `cursor-cli`, `acp-engine`, `code-mcp`).
- Consequences for that Bot, all through existing mechanics: no coding tools in its list; the claude-code `guide` is not injected because a guide needs an owning tool in the turn (S/snapshot.ts:290-293); the repo context block is already empty with no repo; the base prompt carries no coding line (GP-3); the greeting names no coding app (proactive/greet.ts:17-18 lists enabled non-core plugins).
- The model path is MA-1's and is not touched here.

### 2.2 ⌘T and ⌘N
- Both open the New tab page (R/context.tsx:511-518, Stage.tsx:102). The page keeps Favorites, Library, open pages, the Computer group (screen, Terminal), Recent.
- It drops "Start a coding task…" (R/lib/openBox.ts:96, 161), "Start coding session" (:100) and the `/c`, `/code`, `/coding` shortcuts (:211) until coding is in use (rule 7). Terminal stays (DECISIONS: Terminal works outside Dev mode).
- ⌘N keeps today's meaning. The macOS menu label "New Chat" for ⌘N (D/main/appMenu.ts:57) is the audit's known misnomer and is not this change's job.
- New Bot dialog: templates stay (R/lib/templates.ts:13-52); Coding is listed last and is the one-click way to a coding Bot.

### 2.3 An existing owner's upgrade
Nothing is rewritten. Specifically:
- Every stored Bot keeps its `plugins` list. `Agents.create` is the only reader of `defaultIds()` (agents.ts:71), so the main Bot and every Bot that exists keep the coding family and all coding tools. A test fixture pins this (GP-2).
- Threads, `claude_code_sessions`, projects, worktrees, PR links and watches are untouched. No migration runs.
- The desktop coding plugin stays on app-wide (`enabledDesktopIds`, R/lib/pluginHost.ts:134-143 reads `disabledPlugins`, default `[]`), so the Coding pane, session tabs and Settings > Connections > Claude Code work as before. Owner-started sessions do not depend on a Bot's list: engines check `ctx.plugins.isOff(...)` (S/plugins/codex-cli/index.ts, `admit`), and the start route hosts on `ensureMain()` (S/plugins/claude-code/ownerstart.ts:137). GP-2 adds a test that a Bot without `claude-code` still has its owner-started session run and its approvals answered.
- What changes in the UI for everyone, because it is placement and the owner asked for it: the sidebar footer links "Pull requests" and "Issues" go; the pages open from the Coding pane and a coding tab instead. The macOS "Coding Actions" submenu is greyed outside a coding tab. PR links in Bot chat text become plain links. New tab coding rows hide until coding is in use (an owner with sessions sees them).
- The stored footer-hidden key (`boathouse.railFooterHidden`, R/lib/railFooter.ts:11) keeps working for Usage; ids `prs` and `issues` in it are ignored.
- Decision (was open question 1): the existing main Bot stays as it is, and nothing is rewritten silently. The owner asked for a general default and runs the existing install, so GP-6b adds a one-time, owner-visible toast on the first launch after the upgrade when the main Bot holds `claude-code` and the owner has no session and no project: "Tabby can code. Make it general?" with one action, "Make Tabby general", which removes the coding family from that Bot's list (the owner acts; a second toast never appears; the Bot editor reverses it). Dismissing it changes nothing. The toast is a generic notice registered by the claude-code desktop plugin.

## 3. The gate

### 3.1 One definition
"Coding tab" = a Stage item whose kind declares scope `coding`. The scope is declared by the kind's own plugin, never listed in core.

### 3.2 Where it is computed
- **Renderer (new generic hook, GP-1, its own commit):** `TabKind` in R/lib/tabKinds.ts gets `scope?: string | ((tab: StageItem) => string | undefined)`. A new R/lib/tabScope.ts exports `scopeOf(item)`, `frontScope(stage)` and `useFrontScope()` (reads `currentItem(useStage())`). Pure functions, unit-tested on fake kinds. Today four hand checks exist and they are four different predicates (verified in CODE): R/components/Stage.tsx:300 is `kind in {code, codeview}` (⌘⇧J keeps the terminal view); R/plugins/claude-code/palette.ts:38 is `kind === 'code'` and the next lines use `cur.ref` as a session id; R/lib/menuState.ts:11 is `kind === 'code'` giving `closeTarget: 'thread'` (closing a session closes its thread, not a scope); R/plugins/claude-code/sessions/actions.ts:16 `currentSessionId` returns `ref` only for `code`. Only the question "is a coding page in front" uses `scope`. Session-id questions stay exact: a second helper `frontSessionId()` (in tabScope-free claude-code code, `kind === 'code'`) serves palette.ts, `currentSessionId` and `closeTarget`, so `pulls`, `issues`, `issue` and the Coding pane never yield a session id or a 'thread' close. Stage.tsx:300 (⌘⇧J) is not moved: it keeps today's list `code`, `codeview`, so ⌘⇧J still opens Downloads on a PR list, an issue page and the Coding pane exactly as today (no changed key).
- Registrations (plugin files, commit 2 of GP-1): `code`, `codeview` (R/plugins/claude-code/tab/kind.tsx:41,43), `pulls` (R/plugins/pulls/PullsTab.tsx:152), `issues` and `issue` (R/plugins/issues/IssuesTab.tsx:110,119) declare `scope: 'coding'`. The `pane` kind (R/components/tabKinds.tsx:122) declares it as a function: `ref === 'Sessions' ? 'coding' : undefined`. `terminal` stays unscoped (DECISIONS: terminal works everywhere).
- **Menu bar:** `menuStateOf` (R/lib/menuState.ts:8-15) adds `scope`; main's `MenuState`, `MENU_STATE0` and `parseMenuState` (D/main/appMenu.ts:12-18) carry it, and `menuPatches` (appMenu.ts:32) enables the PR-page items by `scope === 'coding'`, but the "Coding Actions" items (every one needs a session, SessionKeys.tsx:53) by a separate field `sessionFront: boolean` (true only when a `code` session is in front). `MENU_STATE0` defaults `scope` to none and `sessionFront` to false, so the items stay grey until the first state arrives. The menu already has state-driven items, so this is the existing mechanism.
- **Server:** one function `codingOn(ctx, agent)` in the claude-code plugin (new file S/plugins/claude-code/gate.ts): the Bot's plugin list holds `claude-code`, or the Bot hosts a live or unsettled session it can see (`visibleTo`, S/plugins/claude-code/control.ts). The server has no notion of which tab is in front (audit 5.1), so the Bot is its scope. Wiring (GP-3): the plugin's existing `turnAgent` hook (S/plugins/types.ts:151, run for every plugin that is not off, S/turnhooks.ts:21) adds `claude-code` to the turn's Bot when it hosts a session, so a general Bot that the owner just handed a coding session can read and steer it. Verified: `turnAgent` is applied in `converse` (S/loop.ts:1517) before the snapshot is built, `ctxpanel` and `chatprefs` already use it, and child workers use `t.agent` (loop.ts:2173). The hook must stay synchronous and cheap, so the session lookup is a sync store read. No fallback that writes a stored Bot: the earlier idea of the owner start adding `claude-code` to the host Bot's list is dropped (it was a permanent write against rule 4). GP-3's first task is a test that a turn's snapshot lists `code_status` for a Bot that hosts a session and does not list the plugin.
- **Renderer, per Bot:** a tiny helper `botHas(agent, pluginId)` (R/lib/botPlugins.ts, replacing the two ad hoc `plugins.includes('computer')` checks at NewTabPage.tsx:81 and OpenBox.tsx:69).
- **Coding in use:** `useCodingInUse()` in the claude-code desktop plugin: `codeApi.config()` has repos, or any session exists, or any Bot has `claude-code`. The palette already calls `codeApi.config()` (palette.ts:30).

### 3.3 How each check works
| Surface kind | Check |
|---|---|
| Keys, palette rows, composer, header chips inside a coding tab | already scoped by living under the session; session-id keys and palette rows keep an exact `code` check (`frontSessionId()`), page-level rows use `frontScope() === 'coding'` |
| macOS Coding Actions | menu state `sessionFront`, greyed otherwise; PR-page items by `scope` |
| Footer links, Details launchers, PR link hover | removed from non-coding places; the pages open from coding places |
| New tab coding rows, iOS rows | `useCodingInUse()` / the server summary flag |
| Agent tools | not in the Bot's list, unless `codingOn`; `code_pr` also needs a git-backed session |
| Prompt text | removed from prompt.ts; the claude-code `guide` carries it, so it appears only with the tool |

New generic hooks, each its own commit: GP-1 `TabKind.scope` plus `tabScope.ts` plus menu state; GP-2 `PluginManifest.optIn`. Everything else uses hooks that exist (`turnAgent`, `ToolDef.when`, `guide`, `context`, `registerPanelSurface`, `PluginModule.desktop`).

## 4. Every surface from the audit

K = keep everywhere, C = coding tabs only, R = remove, M = moved (new home named). Package column says who changes it.

| Surface (audit ref) | Decision | Reason | Pkg |
|---|---|---|---|
| Onboarding five steps (1.1) | K | no coding words | GP-6 checks step 4 |
| Settings > Get started "Coding agents" (3.2) | K | Settings is where you go | GP-8 copy |
| Default Bot: coding plugin family (1.4) | R from new-Bot defaults; K for existing | rule 3, rule 4 | GP-2 |
| Template "Coding" (1.2) | K, listed last, list unchanged (`claude-code` only; engines do not read the Bot's list) | the opt-in path | GP-2 (order only) |
| Templates "Inbox", "Research" (1.2) | K | already general | none |
| Base prompt lines 11, 25, 34, NO_BOX renumber (3.4, 4.1) | R coding wording, text moves to claude-code guide | core text must not name a coding tool a Bot may lack | GP-3 |
| claude-code `guide` (4.2) | K, tool-gated; fix the wrong "owner never starts one by hand" | only with the tool | GP-3 |
| claude-code `context` block (3.4) | K | already empty without a repo | none |
| `code`, `code_status`, `code_control`, `code_terminal`, `terminal_read`, `request_link_machine` (1.4) | C (Bot has coding on or hosts a session) | rule 3 | GP-3 |
| `code_pr` (3.4) | C; refused with a plain sentence when the Bot has no git-backed session (a `denyTool` refusal, not `when`: a passing `when` moves the tool into the eager prompt suffix, snapshot.ts:201-203, and would add the long four-forge description to every turn) | PR tool | GP-3 |
| A one-line hint when coding is off but a repo exists (Bot can offer it) | K, tool-gated `context` line from claude-code, reusing the off-plugin mechanism (`connectNote` / suggestable, registry.ts:272, 351); no core text | the Bot must know coding is one step away | GP-3 |
| Issues, Watches, Missions PR fields, Bot-computer `ws_*` tools (3.4) | K | already off by default or scoped inside a mission | none |
| Header PR chip, Diff and Files buttons, handoff links (3.1) | C | inside the tab | none |
| Details: Version control, Pull requests, Linked items, Workspace, Commit sheet (3.1) | C | inside the tab | none |
| "Pull request" view and "+" row (3.1) | C; lift the Dev-mode gate (surfaces.ts:20) | owner wants PRs in coding tabs | GP-5 |
| Diff view with line comments (3.1) | C | inside the tab | none |
| Composer branch strip, `#` PR picker, `/commit /pr /diff /files /review` (3.1) | C | inside the tab | none |
| PR keys (copy link, copy number, workspace mode, new worktree thread, switch branch) (3.1) | C | gated by session in front (`currentSessionId`, unchanged predicate) | none |
| Palette: copy branch, link PR, PR rows (3.1) | C | session-id rows keep `kind === 'code'` via `frontSessionId()`; page-level rows use `frontScope()` | GP-1 |
| Palette: "New session in …" rows (3.1) | K, plus one always-on "Start a coding session…" | rule 5 | GP-6 |
| macOS Go > Coding Actions (3.1) | C (greyed unless a `code` session is in front) | menu state `sessionFront` | GP-1, GP-4 |
| Sidebar footer "Pull requests" and "Issues" (3.2) | R | outside a coding tab | GP-4 |
| Pull requests page `pulls`, Issues pages `issues`/`issue` (3.2) | C; opened from the Coding pane header and a coding tab's "+" menu | the page is a coding page | GP-5 |
| "Pull requests" and "Issues" launchers in every Bot's Details (3.2) | R | outside a coding tab | GP-4 |
| PR links in chat text: hover card, open in PR page (3.2) | C; Bot chat shows a plain link | PR surface | GP-4 |
| `claude-code.session` chat card with PR chip and Open PR (3.2) | K | exists only after a session was started; it is the door to the tab | none |
| Coding sessions list rows with branch and PR text (3.2) | C | it is the Coding pane | none |
| Start box, Add project, clone and publish (3.2) | C (Coding pane) | | none |
| Settings > Claude Code app page, Issues settings (3.2) | K | Settings | GP-8 copy |
| Coding notifications "merged" (3.2) | K | tied to sessions that exist | none |
| PR watch (3.2) | C | per PR, owner switched on | none |
| Bot editor: Coding engine, Coding model, "Code mode runs on" (4.7) | C: shown only when the Bot has `claude-code` (the Code-mode field stays) | per-Bot coding settings | GP-6b |
| New tab: "Start a coding task…", "Start coding session", `/c` (4.5) | hide until coding in use | quiet entry | GP-6a |
| New tab Terminal row (4.11) | K | DECISIONS | none |
| ⌘⇧C, Go > Coding, Coding pane, sidebar folder drop (4.6) | K | rule 5 | none |
| Computer pane: coding sessions list and its empty text (4.6) | show only when sessions exist; text becomes "No computer yet." | general Bot | GP-6b |
| iOS Work: "Pull requests" row, "New coding session", session menu (3.3) | PR row only when a session has a branch or PR; coding rows only when coding in use | rule 7 | GP-7 |
| iOS sidebar "New coding session", "Work in progress", Apps tile (3.3) | same | | GP-7 |
| Docs and copy: BOATHOUSE.md, "Your Bot starts Claude Code sessions from chat." (4.12), pulls/issues comments (6) | fix to match | | GP-8 |
| Missions worktree and PR fields, destructive-command floors for git, Settings coding pages (4.10, 4.13) | K | safety or Settings | none |

## 5. Packages

Common to all: repo rules (plugins first; no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts; a new generic hook in its own commit); typecheck for each touched package and `pnpm test:scoped`; e2e spec at packages/desktop/e2e/pr/<branch-slug>.spec.ts, where the slug is the branch with "/" turned into "-" (the repo's own pattern, for example fix-kb-1-cmd-b-menu.spec.ts); chat selectors scoped to the visible chat (DECISIONS); heavy jobs through P/audit-1219/tools/heavy.sh; never port 4000 or ~/.boathouse. Every UI package adds a before and after screenshot of its surfaces. Docs/ui/REFERENCE.md is regenerated (`pnpm ui:ref`) if ui.tsx or tokens change (none planned).
Order: GP-1 and GP-2 start together (GP-2 after QF-E2 merges, or rebased on fix/qa-qf-e2). GP-3 can run in parallel with GP-2 (a test fixture creates a Bot without the plugin directly). GP-5 after GP-1. GP-4 after GP-5. GP-6a after GP-1 and GP-2. GP-6b after GP-6a and after the integrations packages (QF-J, INT) that edit appsList.ts. GP-7 after GP-6a. GP-8 last.
Baselines: the prompt-budget test and the desktop locale-parity test already fail on origin/build (INT-1220). Each package records the baseline failure first and is measured as "no new failure, and for GP-3 the budget number goes down against the measured baseline". New desktop strings use `t()` with locale keys and are measured against the I18N package's state at merge time.

### GP-1: the coding scope hook
Worktree gp-1, branch feat/gp-1-coding-scope.
- **Findings**
  1. No tab kind can say which family it belongs to (R/lib/tabKinds.ts:26-35 `TabKind`; audit 5.2, 5.3).
  2. Four hand checks exist and they are four different predicates: R/components/Stage.tsx:300 (`kind in {code, codeview}`), R/plugins/claude-code/palette.ts:38 (`kind === 'code'`, then `cur.ref` as a session id), R/lib/menuState.ts:11 (`closeTarget: 'thread'` for `code`), R/plugins/claude-code/sessions/actions.ts:16 (`currentSessionId`, `code` only). They are not one scope.
  3. The macOS "Coding Actions" submenu is not state-driven (D/main/appMenu.ts:60, 169); the chords act only in a session (SessionKeys.tsx:53) but the items always look live.
  4. `MenuState` has no scope (appMenu.ts:13-14).
- **Required change**
  - Commit 1, generic hook: `TabKind.scope`, R/lib/tabScope.ts (`scopeOf`, `frontScope`, `useFrontScope`), unit tests on fake kinds, no coding names in it.
  - Commit 2: register scope on `code`, `codeview`, `pulls`, `issues`, `issue` and the `pane` function; `menuStateOf` and `MenuState` gain `scope` and `sessionFront`; `menuPatches` enables the "Coding Actions" items only when `sessionFront` and PR-page items by `scope`; `MENU_STATE0` defaults to none/false. Keep the three session-id checks (palette.ts:38, `closeTarget`, `currentSessionId`) on `kind === 'code'` through one `frontSessionId()`; leave Stage.tsx:300 on `code`, `codeview`. Only page-level palette rows use `frontScope()`.
  - Do not change what any item does; this package only supplies and uses the gate.
- **Tests**
  - Unit: `scopeOf` for string and function scopes and for unregistered kinds; `menuStateOf` with a code item, a pane "Sessions", a pane "Details", a web tab, no item; `parseMenuState` accepts and rejects `scope`; `menuPatches` enables or greys the CODING ids (and `MENU_STATE0` greys them before the first state); for every kind (`code`, `codeview`, `pulls`, `issues`, `issue`, pane Sessions, pane Details, web, none) the four former checks (⌘⇧J list, palette session id, `closeTarget`, `currentSessionId`) give exactly their old answers; "Coding Actions" is enabled only with a `code` session in front.
  - e2e `packages/desktop/e2e/pr/feat-gp-1-coding-scope.spec.ts`: with a Bot chat in front the Go > Coding Actions items are disabled (read the menu through the existing menu test seam); with a fake coding session tab in front they are enabled; ⌘⇧J still opens Downloads in a web tab and not in a coding tab. UNVERIFIED which fixture creates a fake session without the real CLIs: use the one in the existing claude-code e2e specs.
- **Blocking in review**
  - a coding name inside tabKinds.ts or tabScope.ts;
  - a changed behaviour for any current key;
  - a new chord outside appChords.ts;
  - a second place that decides "coding tab".
- **Depends on** none.
- **Files touched** R/lib/tabKinds.ts, R/lib/tabScope.ts (+ test), R/lib/menuState.ts, R/components/tabKinds.tsx, R/components/Stage.tsx, R/plugins/claude-code/{palette.ts, tab/kind.tsx, sessions/actions.ts}, R/plugins/pulls/PullsTab.tsx, R/plugins/issues/IssuesTab.tsx, D/main/appMenu.ts (+ its test). Overlap: appMenu.ts with KB-1 (the View > sidebar item) and I18N (msg wrapping): different lines, merge build before review.

### GP-2: new Bots start general
Worktree gp-2, branch feat/gp-2-general-default.
- **Findings**
  1. Every Bot made after boot gets the coding family: `defaultEnabled: true` on claude-code (S/plugins/claude-code/index.ts:98), codex-cli (codex-cli/index.ts:49), grok-cli (:50), cursor-cli (:51), acp-engine (:57), code-mcp (:178); `defaultIds()` = `defaultEnabled || installable || extraDefaults` (S/plugins/registry.ts:278-280); `Agents.create` takes it (S/agents.ts:71).
  2. Flipping `defaultEnabled` is not safe: `expected()` returns `!m.defaultEnabled` (registry.ts:362), so a Bot that already holds a coding plugin that is not connected would start getting "needs connecting" lines; `syncInstalled`'s `old` set reads `defaultEnabled` too (registry.ts:168). So a separate generic flag is needed.
  3. The "Coding" template lists `claude-code` only, not the engines (R/lib/templates.ts:21), and must keep working after the change.
  4. Engines use `ctx.plugins.isOff` and not the Bot's list: verified for codex-cli, grok-cli, cursor-cli and acp-engine (their `admit`). UNVERIFIED for code-mcp (a search of its files found no `admit`). First task: read it and show a test that an owner-started session on each engine runs for a Bot that does not list it. If one reads the Bot's list, it moves into the claude-code gate instead of being left out.
  5. The Apps page badge reads `defaultOn`, which reads `defaultEnabled`; without a change it would still say "On for new Bots" (registry.ts:69, R/lib/apps.ts:21).
- **Required change**
  - Commit 1, generic hook: `PluginManifest.optIn?: boolean` (S/plugins/types.ts), "installed and on app-wide, but not in a new Bot's starting list; a template, the owner or a plugin hook adds it". `defaultIds()` skips `optIn`. It changes nothing else: `defaultEnabled`, `expected()` and `syncInstalled` are not touched.
  - Commit 2: `optIn: true` on the six coding manifests; `defaultEnabled` stays true.
  - `defaultOn` (registry.ts:69, read by apps.ts:40 and :56 and shown by `defaultBadge`, R/lib/apps.ts:21) returns false for `optIn`, so the Apps page says "Off for new Bots" for the six; a unit test on the `apps.ts` rows pins it.
  - Commit 3: Coding is listed last in the templates. Its plugin list is not changed (it lists `claude-code` only, and the engines do not read the Bot's list, so adding them would change the template for no gain).
  - No migration, no rewrite of any stored Bot.
- **Tests**
  - Unit on fakes (`makeCtx`): a new Bot's list has none of the six, and has memory, web, files, docs, `code`; a Bot created with the Coding template has `claude-code`; a Bot whose stored list contains the six still has them after `createCtx` boots again and after `syncInstalled`; `defaultIds()` lists an installed MCP server as before; the `apps.ts` rows give `defaultOn: false` for the six and the badge reads "Off for new Bots"; the owner-start route creates a session hosted by a Bot without `claude-code`, and its approval card is answerable.
  - Update on purpose and say why: S/agents-default.test.ts, S/plugins/installed-default.test.ts, S/plugins/cutcoding.test.ts, cutengines.test.ts, corefold.test.ts, claude-code/parity.test.ts if they pin the default set (UNVERIFIED which do; the audit opened three).
  - e2e `feat-gp-2-general-default.spec.ts`: fresh data root; the first Bot's Details list shows no coding app; creating a Bot from the Coding template shows it; a session started from the Coding pane still runs against the fake engine.
- **Blocking in review**
  - any stored Bot's list changed;
  - `defaultEnabled` flipped on any plugin;
  - `optIn` used for a non-coding plugin;
  - an engine that stops working for owner-started sessions.
- **Depends on** none.
- **Files touched** S/plugins/types.ts, S/plugins/registry.ts (`defaultIds`, `defaultOn`), the six manifests above, S/apps.ts (test only), R/lib/templates.ts (order), the pinned tests. Overlap: QF-E2 (`fix/qa-qf-e2`, d20337f89) rewrites `defaultOn` and its comment in registry.ts and edits types.ts: same lines, same behaviour area (what a new Bot gets). GP-2 starts after QF-E2 merges, or rebases onto it. MA-1 does not touch these files.

### GP-3: the Bot's tools and prompt follow coding on
Worktree gp-3, branch feat/gp-3-coding-tools-gate.
- **Findings**
  1. `code`, `code_pr` and the other five coding tools have no `when` (S/plugins/claude-code/tools.ts:289, 484, 504, 515, 533; prtools.ts:28; linkmachine.ts:20); `ToolDef.when` is the existing per-tool offer gate (S/tools/types.ts:133, applied at S/snapshot.ts:170).
  2. A general Bot that hosts an owner-started session has no way to read it: `agentId` is the main Bot (ownerstart.ts:137) and the tools come only from the Bot's list.
  3. Base prompt names coding to every Bot: S/prompt.ts:11 ("or Claude Code sessions", "Never use it for a coding CLI"), :25 ("Claude Code is only for real multi-file coding in a repo."), :34 (ladder rung 7 "Delegate real multi-file coding in a repo to a coding session (code)"), the NO_BOX variant renumbers rung 7 at :63. Line :52 ("a force push") is a safety stop and stays.
  4. The claude-code `GUIDE` says "the owner never starts one by hand" (claude-code/index.ts:49-50), which is false (Coding pane, ⌘⇧C).
  5. The `code` and `code_pr` descriptions are long and name four forges (tools.ts:290, prtools.ts:31); they reach any Bot whose tool search lists them.
- **Required change**
  - Commit 1: S/plugins/claude-code/gate.ts `codingOn(ctx, agent)` (section 3.2) and `gitBacked(ctx, agent)`.
  - Commit 2: claude-code `turnAgent` adds `claude-code` to the turn's Bot when it hosts a live or unsettled session (sync store read). The first test shows a turn's snapshot lists `code_status` for such a Bot. No stored Bot is written.
  - Commit 3: `denyTool` on `code_pr` returns a plain refusal when the Bot has no git-backed session. No `when` on it: a passing `when` is placed in the eager suffix (snapshot.ts:201-203) and would ship the long four-forge description on every turn and move the cache breakpoint when a session appears. The other six stay offered whenever the plugin is active for the turn.
  - Commit 3b: a claude-code `context` line, shown only when coding is off for the Bot and a repo is known, saying coding is available and the owner can start it from the Coding pane or turn on Coding for this Bot. It reuses the off-plugin mechanism (registry.ts:272, 351); core text does not grow.
  - Commit 4: prompt.ts loses the coding wording on lines 11, 25 and 34 (text removed, not added; rung 7 becomes "Delegate long work to a worker (task)"; the NO_BOX renumber at :63 follows). The coding rung and "never use Claude Code for file operations" move into claude-code's `GUIDE`, which already rides only with the tool. Fix the "never starts one by hand" sentence.
- **Tests**
  - Unit on fakes: for a Bot without the plugin, the tool list has none of the seven; with the plugin it has them; with a hosted session and no plugin it has them; `code_pr` is absent without a git-backed session and present with one; the system prompt of a default Bot contains none of "Claude Code", "code_pr", "pull request", "coding session"; a Bot with the plugin gets the guide text; `code_pr` returns the refusal with no git-backed session; the hint line appears only when coding is off for the Bot and a repo exists (server unit test, replacing any fake-provider assertion). Budget gate: record the failing promptbudget baseline on origin/build first, then show the measured token number goes down against it (not "passes"). `snapshot.golden.json` (two hits of the rung-7 text) is regenerated on purpose and `toolrefs.test.ts` is updated, each with the reason stated. A grep test fails if prompt.ts names a coding tool.
  - e2e `feat-gp-3-coding-tools-gate.spec.ts`: a fresh Bot's real turn snapshot (not a scripted reply) has no `code` tool; after the owner starts a session from the Coding pane the same Bot's snapshot lists `code_status` and it can read its status.
- **Blocking in review**
  - a net increase of text in prompt.ts;
  - feature names added to snapshot.ts or loop.ts;
  - an existing Bot that loses a coding tool;
  - the PR tool succeeding for a Bot with no git-backed session;
  - an eager-suffix token increase from a `when` on a coding tool.
- **Depends on** none (a fixture creates a Bot without the plugin directly; it can run in parallel with GP-2).
- **Files touched** S/plugins/claude-code/{gate.ts, index.ts, tools.ts, prtools.ts} (+ tests), S/prompt.ts, S/promptbudget.test.ts, S/snapshot.golden.json, S/toolrefs.test.ts and the prompt test that pins the rung text. Overlap: MA-4 may touch tool descriptions and prompt text; the second to merge rebases.

### GP-4: PR surfaces leave the places that are not coding tabs
Worktree gp-4, branch feat/gp-4-prs-out-of-chat.
- **Findings**
  1. The sidebar footer shows "Pull requests" and "Issues" in every window (R/components/Sidebar.tsx:503-505 `footerAll`; R/lib/railFooter.ts:4-8 `FOOTER_LINKS`; the toggles in R/pages/Settings.tsx:502).
  2. Every Bot's Details tab has a Pull requests and an Issues launcher through `<PluginPanels slot="bot-details">` (R/components/StagePanels.tsx:165; R/plugins/pulls/index.ts:5-8; R/plugins/issues/index.ts:5-8). The comments there ("Off until the plugin is enabled on a Bot") are untrue: the gate is app-wide.
  3. PR links in Bot chat text get a hover card and open the PR page (R/components/Markdown.tsx:27, 194; R/plugins/pulls/PrLink.tsx:11-60).
  4. The "Coding Actions" menu items look live in a chat window (appMenu.ts:169); GP-1 greys them.
- **Required change**
  - **Moved to LG-RAIL (owner, 2026-12-20 about 21:05: the foot has only +, Library and Settings):** removing the footer links, `FOOTER_LINKS`, `footerAll` and the Settings > Appearance switches. GP-4 no longer touches Sidebar.tsx, railFooter.ts or the footer switches; finding 1 is LG-RAIL's.
  - Remove the two `bot-details` screens from the pulls and issues desktop plugins; keep the launcher components for GP-5 to reuse. Fix the comments.
  - In Markdown.tsx a PR URL renders as a normal external link. This also strips the PR hover from Markdown rendered inside a coding tab (FileViews.tsx uses `Markdown`); the coding host passes a flag (`prLinks`) to keep it there, so coding tabs lose nothing; `PrLink` stays in the coding transcript renderer (tab/PlainMarkdown.tsx:6-20, 41), where a coding tab hosts it. The generic Markdown file loses its import of the pulls plugin.
  - The GP-1 menu patch already covers the menu; this package adds the e2e that proves it.
- **Tests**
  - Unit: `panelsIn(snap,'bot-details')` has no pulls or issues panel; Markdown renders a GitHub PR URL as a plain anchor. (The footer tests are LG-RAIL's.)
  - e2e `feat-gp-4-prs-out-of-chat.spec.ts`: in a Bot chat window Details has no PR or Issues row, and a PR link in a reply is a plain link; in a fake coding tab the PR chip and PR link hover still work.
- **Blocking in review**
  - any PR page left reachable only from a removed link (GP-5 must be merged first and its entry points must work);
  - a hover card still in Bot chat;
  - deleted PR code that GP-5 needs.
- **Depends on** GP-5, GP-1.
- **Files touched** R/components/Markdown.tsx, R/plugins/pulls/index.ts, R/plugins/issues/index.ts. (Sidebar.tsx, railFooter.ts and the Settings footer switches moved to LG-RAIL on 2026-12-20.)

### GP-5: the PR and Issues pages live in the coding place
Worktree gp-5, branch feat/gp-5-prs-in-coding.
- **Findings**
  1. Once GP-4 removes the footer links and Details launchers, the pages need a coding home. Today the only in-tab doors are the "+" menu rows (R/plugins/claude-code/tab/surfaces.ts:20 "Pull request" per session; :22 "Issue" per session) and PrLink.
  2. The per-session "Pull request" view is behind Dev mode (surfaces.ts:20 `c.devMode ? null : 'Turn on Dev mode to see pull requests here'`) and is not in the header buttons (CodeSessionTab.tsx:438). The owner wants PRs in coding tabs; a Dev-mode switch hides them from the very place they belong.
  3. There is no entry for the cross-repo list from the Coding pane (R/components/StagePanels.tsx:69 `SessionsPanel`; R/plugins/claude-code/sessions/SessionsPanel.tsx).
- **Required change**
  - Add two `registerPanelSurface` rows in the claude-code tab ("Pull requests (all)" and "Issues (all)"), opening kind `pulls`/`issues` with ref `all`. The existing generic mechanism, no new hook.
  - Add two links in the Coding pane header. Both pages are scoped `coding` by GP-1, so they count as coding tabs when open.
  - Palette: "Open pull requests" and "Open issues" (R/plugins/issues/palette.ts and a new pulls one) are offered only when `frontScope() === 'coding'`.
  - Lift the Dev-mode gate on the session "Pull request" view; keep the git requirement. Add a "Pull request" header button when the session has a branch and a forge.
  - Keep `beside: true` opening.
- **Tests**
  - Unit: surface `unavailable()` for each of: no git, no forge, git present; palette rows present only in scope.
  - e2e `feat-gp-5-prs-in-coding.spec.ts`: from the Coding pane header open the PR list (fake `gh`); from a fake session's "+" open the PR view without Dev mode; both pages are coding-scoped (Coding Actions enabled while open).
- **Blocking in review**
  - a PR page reachable from a non-coding window;
  - the Dev-mode gate lifted for anything else;
  - a new hand-written "is coding" check.
- **Depends on** GP-1.
- **Files touched** R/plugins/claude-code/tab/{surfaces.ts, CodeSessionTab.tsx}, R/plugins/claude-code/sessions/SessionsPanel.tsx, R/plugins/pulls/palette.ts (new), R/plugins/issues/palette.ts, R/plugins/pulls/PullsTab.tsx, R/plugins/issues/IssuesTab.tsx.

### GP-6: coding entry points are quiet until coding is in use
Split for review size. GP-6a (worktree gp-6a, branch feat/gp-6a-quiet-entry): New tab rows and slash entries (finding 1), `botHas`, `useCodingInUse` (finding 6), the palette row (finding 5); files R/lib/{openBox.ts, botPlugins.ts}, R/components/{NewTabPage.tsx, OpenBox.tsx}, R/plugins/claude-code/{palette.ts, index.ts}. GP-6b (worktree gp-6b, branch feat/gp-6b-quiet-settings): BotEditor fields (finding 2), Computer pane (finding 3), the onboarding filter (finding 4) and the one-time "Make Tabby general" toast of section 2.3; files R/components/{BotEditor.tsx, StagePanels.tsx, onboarding/appsList.ts}. GP-6b depends on GP-6a and merges after the integrations packages (QF-J, INT) that edit appsList.ts. Everything below applies to the package that owns the finding.
Worktree gp-6 (now gp-6a and gp-6b above).
- **Findings**
  1. The New tab shows "Start a coding task…" and "Start coding session" to every Bot (R/lib/openBox.ts:96, 100, 161; NewTabPage.tsx:118-119 `coding`), and `/c`, `/code`, `/coding` (openBox.ts:211-212).
  2. Every Bot's editor shows Coding engine, Coding model and "Code mode runs on" (R/components/BotEditor.tsx:503-506).
  3. The Computer tab of a chat Bot lists coding sessions and its empty text says "No computer or coding sessions yet." (R/components/StagePanels.tsx:250-253).
  4. Onboarding step 4 builds its cards from `connectableApps()` (R/components/onboarding/appsList.ts:4-5); UNVERIFIED whether a coding app card appears. Check and filter if so.
  5. The palette offers "New session in …" rows always (claude-code/palette.ts:30-36) but no single plain "start coding" row.
  6. Two ad hoc per-Bot plugin checks exist (NewTabPage.tsx:81, OpenBox.tsx:69).
- **Required change**
  - `botHas(agent, id)` (R/lib/botPlugins.ts) replaces the two ad hoc checks; `useCodingInUse()` in the claude-code desktop plugin.
  - `tabModel` gets `coding` = coding on app-wide AND in use AND the owner is a Bot; slash entries `/c` drop the same way.
  - Bot editor: the two coding fields show only when the form's plugin list holds `claude-code`; they appear the moment the owner switches it on.
  - Computer pane: coding list only when sessions exist; empty text "No computer yet."
  - Palette: one always-on "Start a coding session…" row that opens the Coding pane start box.
  - Onboarding step 4: `connectableApps` is core, so it filters on the manifest flag (`optIn` carried onto `AppRow`), never on an id list; the filter applies whether or not a coding card appears today (finding 4 is verified first).
  - New desktop strings ("Start a coding session…", "No computer yet.", the toast, palette rows) use `t()` with locale keys.
- **Tests**
  - Unit: `tabModel` rows with and without `coding`; `/c` with no coding row falls through; `useCodingInUse` for each of its three triggers; BotEditor coding fields on and off by plugin list.
  - e2e `feat-gp-6-quiet-coding.spec.ts`: fresh root: New tab has no coding row, ⌘K finds "Start a coding session…", ⌘⇧C opens the Coding pane start box; after adding a project the New tab row appears; the New Bot dialog's Coding template makes a Bot whose editor shows the engine fields.
- **Blocking in review**
  - a coding path that becomes unreachable on a fresh root;
  - a Bot setting deleted or reset;
  - a changed ⌘T, ⌘N or ⌘⇧C.
- **Depends on** GP-1, GP-2 (GP-6b also GP-6a).
- **Files touched** R/lib/{openBox.ts, botPlugins.ts}, R/components/{NewTabPage.tsx, OpenBox.tsx, BotEditor.tsx, StagePanels.tsx}, R/plugins/claude-code/{palette.ts, index.ts}, R/components/onboarding/appsList.ts. Overlap: BotEditor.tsx with I18N and MA-3 (model fields), NewTabPage.tsx with I18N, appsList.ts with the integrations packages (INT) and MA-1's Connect step: coordinate by merging build first. This package does not touch Connect.tsx or onboarding/index.ts.

### GP-7: iOS shows coding only where coding is
Worktree gp-7, branch feat/gp-7-ios-quiet-coding.
- **Findings** (audit 3.3, re-check the lines first; the Swift paths in the audit were not re-opened)
  1. The Work list always shows "Pull requests" (ios/Boathouse/Views/Work/WorkView.swift:41, PullRequestsView.swift) and "New coding session" (:46-47).
  2. The sidebar menu shows "New coding session" and "Work in progress" and the Apps grid shows a `coding` tile (Views/Sidebar/SidebarView.swift:200-201, 343-347, 384).
  3. The server has a summary route the phone already reads (`/api/claude-code/summary`, listed in claude-code/index.ts principalScopes). UNVERIFIED which fields it returns.
- **Required change**
  - Server: the summary gains `used: boolean` (a project, a session, or a Bot with coding on), computed by `codingInUse` in the claude-code plugin; the PR row needs `sessions.some(branch || pr)`.
  - iOS: the PR row, the new-session row, the sidebar entries and the Apps tile read it. Anything for an already-running session stays.
- **Tests**
  - Server unit: `used` for each trigger. `swift test --package-path ios/BoathouseKit` with a fake summary for both states. A simulator build of the app target (`xcodebuild ... CODE_SIGNING_ALLOWED=NO`); never sign, never a real device. If the target fails only on the known compile error at WorkflowsView.swift:19, fix that minimally and say so.
  - e2e: not applicable to iOS; the desktop spec `feat-gp-7-ios-quiet-coding.spec.ts` covers the server summary through the fake pairing client. Simulator screenshots for both states, as the iOS rule asks.
- **Blocking in review**
  - an iOS user with running sessions losing access to them;
  - an Apple signing change.
- **Depends on** GP-6a.
- **Files touched** S/plugins/claude-code/{summary route file, gate.ts}, ios/Boathouse/Views/Work/*.swift, ios/Boathouse/Views/Sidebar/SidebarView.swift, ios/BoathouseKit (a model field and its test).

### GP-8: copy and docs follow
Worktree gp-8, branch feat/gp-8-gp-copy.
- **Findings**
  1. docs/guide/BOATHOUSE.md (the boathouse-guide skill body) was not read by the audit; it must say what the new defaults are, where PRs live, and how to turn coding on.
  2. R/plugins/claude-code/CodeAppView.tsx:29-33 says "Your Bot starts Claude Code sessions from chat." That is true only for a Bot with coding on.
  3. Comments at R/plugins/pulls/index.ts:4 and issues/index.ts:4 (GP-4 fixes them; this package checks no stale copy remains).
  4. The PR body of every GP package, DECISIONS.md entry 2.
- **Required change** the text above, one short "General purpose by default" section in BOATHOUSE.md, and a line in DECISIONS.md under the 2026-12-20 evening section.
- **Tests** the existing doc and copy tests (shortcuts and guide pins); `pnpm i18n:check` if strings change; e2e spec `feat-gp-8-gp-copy.spec.ts` that opens Settings > Connections > Claude Code and reads the new line.
- **Blocking in review** a claim in the docs that the code does not do.
- **Depends on** GP-2 to GP-7 merged.
- **Files touched** docs/guide/BOATHOUSE.md, R/plugins/claude-code/CodeAppView.tsx, locales if i18n requires.

## 6. Open questions for the owner

1. **Existing owners' main Bot.** Decided (section 2.3): stored Bots are left alone (rule 4); a one-time owner-visible toast offers "Make Tabby general" as a one-click action. Nothing is rewritten silently.
2. **The Pull request view behind Dev mode.** GP-5 lifts the gate so PRs show in coding tabs without Dev mode. Recommended: yes. It was a hidden-by-default choice from before the owner asked for PRs in coding tabs, and DECISIONS "Match T3 fully" wants them built.
3. **iOS Work tab.** Hide only the PR and coding rows until coding is in use, or hide the whole Work tab? Recommended: hide the rows only. The tab also holds sessions started from the desktop, and the tab is cheap to leave.
4. **A fresh install and the Settings "Claude Code" app card.** Keep it visible in Settings > Connections? Recommended: keep. Settings is where an owner goes to turn things on, and it is how they find coding.
5. **Integrations (Slack, Notion, Linear and the rest).** Not part of this design. The INT packages own the catalog; where they touch the onboarding app list (appsList.ts), GP-6b's filter must merge with them. No decision is needed here.

## Changes after check

Review: design/gp-1220/2-check.md. Each issue was verified against CODE (int-base-1220) first.

1. Major, GP-1 four different predicates. Verified: Stage.tsx:300 is `code`/`codeview`; palette.ts:38 `kind !== 'code'` then uses `cur.ref` as session id; menuState.ts:11 `kind === 'code'` gives 'thread'; actions.ts:16 `code` only. Changed: sections 3.2, 3.3, table rows, GP-1 findings, change and tests. Session-id checks stay exact via `frontSessionId()`; Stage.tsx:300 is not moved (⌘⇧J unchanged); `scope` serves page-level rows only; "Coding Actions" is enabled by a separate `sessionFront` field; `MENU_STATE0` defaults to none/false. The test now asserts old answers for every kind.
2. Major, GP-2 `defaultOn` and overlap. Verified: registry.ts:69 `defaultOn` reads `defaultEnabled`; apps.ts:40, :56 use it; `defaultBadge` (R/lib/apps.ts:21) prints "On for new Bots". Changed: `defaultOn` returns false for `optIn`, new finding 5, test on the apps rows, and the overlap line names QF-E2 (fix/qa-qf-e2, d20337f89) with GP-2 starting after it or rebased. I did not re-read QF-E2's branch; the check's claim is taken from the in-flight record and GP-2's first step is to rebase and re-check.
3. Major, GP-3 `when` and tests. Verified: snapshot.ts:170 and :201-203 put a passing `when` tool in the eager suffix; `snapshot.golden.json` holds the rung text (two hits); `toolrefs.test.ts` and `promptbudget.test.ts` exist. Changed: `code_pr` uses a `denyTool` refusal, not `when`; golden file and toolrefs added to files touched and tests; the budget gate is "number goes down against a recorded failing baseline". I did not run the budget test (read only), so the baseline failure is from INT-1220 and the package records it first.
4. Major, nothing tells a general Bot coding exists. Accepted. Added a tool-gated claude-code `context` hint (commit 3b) using the existing off-plugin mechanism (registry.ts:272, 351), core text does not grow; the tautological fake-provider e2e is replaced by server unit tests and a real-snapshot e2e.
5. Minor, `turnAgent` fallback. Verified loop.ts:1517 applies it before the snapshot. Fallback dropped, UNVERIFIED removed, first task is a snapshot test, lookup is a sync store read.
6. Minor, rule 2 vs card. Rule 2 now excepts the existing session chat card.
7. Minor, owner's own Bot. Decided: no silent rewrite, one-time owner-visible toast "Make Tabby general" (GP-6b); open question 1 closed.
8. Minor, GP-6 size. Split into GP-6a and GP-6b with the file lists; GP-7 depends on 6a only.
9. Minor, onboarding filter. Filter on the `optIn` flag carried on `AppRow`, not ids; GP-6b merges after QF-J and INT.
10. Minor, smaller points. Template commit dropped (list unchanged, engines do not read the Bot list); the Markdown change now passes a `prLinks` flag from the coding host so coding tabs keep the hover; `t()` and locale keys required with baselines stated; code-mcp has no `admit` in its files (grep), so finding 4 stays UNVERIFIED for it only (the other three engines were confirmed by the check); GP-3 no longer depends on GP-2.
Gap check: `MENU_STATE0` default added to GP-1 tests. No issue was declined.
