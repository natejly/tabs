# Check of design/general-purpose.md (2026-12-20)

Verdict: **changes**. Three major issues and several minor ones. Most file:line claims hold. The structure is sound, but GP-1, GP-2 and GP-3 each have a defect that would break behaviour or a test the design itself says must not break.

P = /Users/natejly/Desktop/personal-agent. CODE = P/wt.noindex/int-base-1220. No outside-service claim is made by this design, so no web search was needed.

## What I confirmed against CODE (no action)

- `defaultIds()`, `expected()` (`!m.defaultEnabled`), `syncInstalled`'s `old` set and `Agents.create` taking `defaultPlugins()`: registry.ts:278-280, 362, 168; agents.ts:71. All as stated.
- `defaultEnabled: true` on all six coding manifests (claude-code:98, codex-cli:49, grok-cli:50, cursor-cli:51, acp-engine:57, code-mcp:178).
- grok-cli, cursor-cli and acp-engine `admit` check `ctx.plugins.isOff(...)`, not the Bot's list. That resolves GP-2 finding 4 for three of four engines. `code-mcp` was not read.
- `turnAgent` exists (types.ts:151, turnhooks.ts:21). It is applied in `converse` at loop.ts:1517 before the snapshot is built, and `ctxpanel` and `chatprefs` already use it. So GP-3's UNVERIFIED point is answerable now: it works for the main turn.
- `ToolDef.when` (tools/types.ts:133) and its use at snapshot.ts:170. Guides need an owning tool (snapshot.ts:290-293).
- Prompt lines 11, 25 and 34 and the NO_BOX renumber at :63. The `replace('7. Delegate', '6. Delegate')` chain depends on the rung text starting "7. Delegate", so GP-3 must keep that prefix.
- The four hand checks (Stage.tsx:300, palette.ts:38, menuState.ts:11, actions.ts:16), appMenu.ts MenuState, FLAGS and `menuPatches`, Sidebar.tsx:503-505, railFooter.ts:4-8, surfaces.ts Dev-mode gate, BotEditor.tsx:503-506, StagePanels.tsx:250-253, openBox.ts:96, 100, 161, 211-212, NewTabPage.tsx:81, 118-120, Markdown.tsx:27, 194 and PlainMarkdown.tsx PrLink use.
- All six pinned test files exist. Worktrees gp-1..gp-8 do not exist under wt.noindex. No branch name clash was found. The integrations worktrees are named intg-n, so no clash there.

## Issues

### 1. major: GP-1 replaces four different predicates with one, which changes behaviour
Section 3.2 and GP-1 say the four hand checks are "the same check" and move to `frontScope()`. They are four different predicates:
- Stage.tsx:300 is `kind in {code, codeview}` (⌘⇧J keeps the terminal view).
- palette.ts:38 is `kind === 'code'`, and the next line uses `cur.ref` as a session id (`codeApi.session(sid)`).
- menuState.ts:11 is `kind === 'code'` giving `closeTarget: 'thread'`. This is "closing a session closes its thread", not a scope.
- sessions/actions.ts:16 `currentSessionId` returns `ref` only for `code`, and SessionKeys.tsx:53 acts on it.

With `pulls`, `issues`, `issue` and the Coding pane scoped `coding`:
- ⌘⇧J would stop opening Downloads while a PR list, an issue page or the Coding pane is in front. That is a changed key, which GP-1 lists as blocking.
- Palette "copy branch" and "link PR" rows would call `codeApi.session('all')` on the PR page.
- `closeTarget` would turn into 'thread' for a PR page.
- "Coding Actions" would be enabled with only the Coding pane or a PR list in front. Every action in it needs a session (SessionKeys), so the items would look live and do nothing. GP-1's own unit test ("the four former hand checks give the same answers for every kind") would fail.

**Fix:** keep the session-id checks (palette, menuState `closeTarget`, `currentSessionId`) on `kind === 'code'`, or add a second helper `frontSessionId()`. Use `scope` only where the question is "is this a coding page" (Stage.tsx:300 and the page-level palette rows). Say explicitly that ⌘⇧J keeps today's list `code, codeview`, or accept and test the change. Enable "Coding Actions" only when a `code` session is in front, with a separate menu-state field, not `scope`.

### 2. major: GP-2's `optIn` leaves `defaultOn` and the Apps page lying, and the package overlap claim is wrong
- `defaultOn` (registry.ts:69) is used by apps.ts:40 and :56, and the Apps UI badge `defaultBadge` (R/lib/apps.ts:21) says "On for new Bots". It reads `defaultEnabled`. After GP-2 the six coding apps would still show "On for new Bots" while a new Bot does not get them. The design never mentions `defaultOn`.
- QF-E2 (in flight, `fix/qa-qf-e2`, d20337f89) already rewrites `defaultOn` and its comment in registry.ts, and edits types.ts. GP-2 section 5 says "Overlap: none with in-flight packages". That is false: same lines, same behaviour area (what a new Bot gets).

**Fix:** `defaultOn` must return false for `optIn`, and add a unit test on `toDto` or `apps.ts` rows (the badge reads "Off for new Bots"). Add QF-E2 to the overlap list. GP-2 starts after QF-E2 merges, or rebases onto fix/qa-qf-e2.

### 3. major: GP-3's `when` on `code_pr` and its tests rest on a pinned snapshot and a test that already fails
- snapshot.ts has `opted = entries.filter((e) => e.def?.when && !e.hot)`. A tool with `when` that passes is placed in the eager suffix, not deferred. So once a git-backed session exists, `code_pr` ships eagerly with its long four-forge description (tools prtools.ts:31). That adds tokens to every turn of that Bot and moves the cache breakpoint at the moment the session appears. The design says only that it is "offered".
- `snapshot.golden.json` contains the rung-7 text (two hits) and pins the tool list. GP-3 names only "the prompt test that pins the rung text". The golden file and `toolrefs.test.ts` are not listed.
- INT-1220 records that the prompt-budget test already fails on origin/build. "promptbudget.test.ts passes with the new, shorter text" cannot be the gate. The package must first record the baseline failure and prove its change moves the number down.

**Fix:**
- Gate `code_pr` without `when` (a `denyTool` or the plugin-list route), or accept the eager cost and measure it.
- Add `snapshot.golden.json` and `toolrefs.test.ts` to the files touched.
- Define the budget gate as "tokens go down against a measured baseline".

### 4. major: nothing tells a general Bot that coding exists but is off, and the e2e proves nothing
After GP-3, a fresh Bot has no `code` tool, no guide and no prompt line. Asked to "fix the bug in my repo", it falls back to `host_shell` (the prompt says file operations are a direct call), or claims it cannot. The design's e2e "has no `code` tool and says so in plain words (fake provider script)" cannot fail: the fake provider scripts the words. The design relies on rule 5 ("one step away") for the owner but gives the Bot no way to offer it.
**Fix:**
- A one-line, tool-gated hint, reusing the existing mechanism for off plugins (`connectNote` / suggestable, registry.ts:270). Core text must not grow. For example, a short `context` line in claude-code when the plugin is off for the Bot.
- A server unit test that the line appears only when coding is off and a repo exists, replacing the fake-provider assertion.

### 5. minor: the turnAgent fallback writes a stored Bot
GP-3 commit 2's fallback (owner start adds `claude-code` to the host Bot's list) is a permanent write that contradicts rule 4. `turnAgent` already works for the main turn (loop.ts:1517; child workers use `t.agent`, loop.ts:2173), and the hook must stay synchronous and cheap, so the session lookup must be a sync store read.
**Fix:** drop the fallback. Say the first task is a test that a turn's snapshot lists `code_status` for a Bot that hosts a session. Resolve the UNVERIFIED, since the call site is known.

### 6. minor: rule 2 contradicts the table
Rule 2 says "a general window never shows" a PR chip. The table keeps the `claude-code.session` chat card with its PR chip, "PR #n", and Open PR in Bot chat (K). Pick one. Recommended: keep the card (it is the door to the tab) and edit rule 2 to say "no PR surface except the card of a session that exists".

### 7. minor: the existing owner's own Bot stays coding-first
The owner asked for a general-purpose default and runs the existing install. Under this design their main Bot keeps all coding tools and the guide. The only change is that the base-prompt rung moves into the guide, which is delivered only when a coding tool is in the turn. DECISIONS says "decide, don't ask". The design hands this to the owner as open question 1. Make a call. Option: a one-time owner-visible toast with a one-click "Make Tabby general" action (the owner acts, nothing is rewritten silently).

### 8. minor: GP-6 is too big for one review
Eight files and six separate behaviours: the New tab rows, `botHas`, `useCodingInUse`, BotEditor fields, the Computer pane, the palette row and the onboarding filter. **Fix:** split into GP-6a (New tab, slash, palette, `useCodingInUse`, `botHas`) and GP-6b (BotEditor, Computer pane, onboarding). GP-7 then depends on 6a only.

### 9. minor: the onboarding filter must not name coding apps in core
GP-6 says "filter coding apps out if finding 4 holds". `connectableApps` (appsList.ts:4-5) is core. Filter on the manifest flag instead (`optIn` carried on `AppRow`), not an id list. Note appsList.ts is also edited by the integrations packages (QF-J, INT); GP-6b merges after them.

### 10. minor: smaller points
- GP-2 commit 3 adds the engines to the Coding template, but today's template lists only `claude-code` and the engines do not read the Bot's list. Drop it, or the "Coding" template's behaviour changes for no gain.
- GP-4's markdown change also strips the PR hover from Markdown rendered inside a coding tab (FileViews.tsx uses `Markdown`). State that, or pass a flag from the coding host.
- New desktop strings ("Start a coding session…", "No computer yet.", the new header and palette rows) need `t()` and locale keys. I18N is in flight and the desktop locale-parity test already fails on build, so say which baseline the packages are measured against.
- code-mcp's `admit` was not checked; GP-2 finding 4 stays for that one engine.
- A package order note: GP-3 needs GP-2 only for a Bot without the plugin in tests; the fixture can create one directly, so GP-3 could run in parallel with GP-2.

## Gap and failure-state check
- Upgrade: covered (no rewrite, owner-start tests). The one gap is issue 7.
- Expired token, offline, revoked grant: not touched by this design (the PR pages and `gh` auth are unchanged). Fine.
- Server down or the renderer without a menu state: `MENU_STATE0` must default `scope` to none and grey the items until the first state arrives. Add this to the GP-1 `parseMenuState` tests.
- Safety stops: unchanged. `code` stays outbound-gated and `parentOnly`; no approval is weakened. Dev-mode lift is only for the PR view.
- Repo rules: no new feature code in loop.ts, prompt.ts (text only removed), snapshot.ts or http.ts; no new chords; each new generic hook is its own commit. OK.
- Packages depend on no real account (fake `gh`, fake engine). Test names can fail, apart from the tautological e2e in issue 4.
