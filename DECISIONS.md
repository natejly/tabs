# Decisions for the 2026-12-19 build (binding; read before building)

## Owner answers, 2026-12-19
1. Land the five open PRs (#1512, #1513, #1517, #1518, #1519) first, after review.
2. "Match T3 fully": where T3 Code has a feature that Tabs cut earlier, build it. This overrides the earlier cuts: terminal only in Dev mode, the coding tab reduced to Diff and Files, the Inbox removal, the trimmed theme set (b6f7b575e), the sidebar resize removal, the voice cut (2026-11-26), the cut OpenCode/ACP/Cursor-SDK engines (update cutengines.test.ts), Favorites instead of bookmarks, and Labs behind Dev mode.
3. Account-gated integrations (Jira, Linear, GitLab, Bitbucket, Azure DevOps, Forgejo, 1Password, Kiro, Pi, Muse, Antigravity, tunnels and port forwarding, external quota sources, phone entry points, SSH, Tailscale) are built against fakes, off by default, and labelled "unverified" in Settings and in the PR.
4. Live spend: tiny real CLI and API calls in throwaway repos only, about $10 in total for the whole effort.

## Defaults stated to the owner
- Chrome parity means Chrome's layout, metrics and behaviour in Tabs's own colours. Chrome's numbers (for example 232 px tabs, a 34 px toolbar) win over current Tabs sizing. Tab strip, tab animation and toolbar metrics start only after PR #1519 (title bar) lands.
- Every change ships with tests and passes an independent review before it merges.

## Design direction
- Lean into Apple's macOS frosted glass (Liquid Glass) in every theme. Glass goes on the navigation and chrome layer. Content stays solid and legible. The old design-test rule that allowed backdrop blur only on the Quick panel, the top rail and the plan dock no longer applies; tests name the surfaces that may blur. The spec will be in audit-1219/design/. Until it lands, new UI uses only the shared ui primitives and tokens (docs/ui/REFERENCE.md), never hard-coded colours, shadows or blur.
- Settings are rebuilt to copy T3 Code's settings structure and look (teardown: audit-1219/design/t3-settings.md). New settings go through the settings registry; packages do not invent their own page layouts.

## PARITY-BACKLOG section 4 (owner questions), decided under answer 2
1. Run survival: build the background user service, so quit, restart and reboot keep runs and resume them.
2. PRs and issues: build the Tabs-native PR list, PR review and Issues surfaces. Tests use fake forge CLIs. Real GitHub through `gh` is allowed for read-only probes only.
3. Terminal-dependent features, and the terminal itself, work outside Dev mode as in T3.
4. Bot browser downloads: allowed with an owner-visible approval card per download, plus a completed-downloads list the Bot can read.
5. Coding sessions may use selected user MCP servers per session or project, behind an approval gate.
6. The new tab page may show a Local servers block.
7. Bookmarks (star, bar, menu) and user tab groups: build them Chrome-style. Favorites in the sidebar stay; bookmarks are separate.
8. iOS: build coding parity in the iOS app and verify it in the iOS Simulator. Android is out of scope. Tabs has no Android client, and building one would be a new product rather than closing a gap. This call is reported to the owner and can be reversed.
9. Chrome pixel parity: yes, using Chrome's numbers, after PR #1519.
10. CLI: ship a bundled `tabs` command with an installer step, like T3's CLI.

## PARITY-BACKLOG section 3 ("Recommended NOT building") is overridden
Build every row in that list except the following:
- git-review-25 and providers-44 (push-hook approval): Tabs runs coding agents with hooks off, so there is nothing to approve. Not applicable while hooks stay off.
- chrome-behavior-105 (certificate interstitial): investigate electron#55799 first. Build it only if a safe Electron path exists; otherwise report why not.
- settings-misc-09 (interface language): build it last, as its own package (string extraction plus a language picker; English stays the default).
- Chrome window chords that collide with app chords (chrome-behavior-002/004/005/007/011): build them as context-sensitive chords. When a web tab has focus, Chrome's meaning wins (per audit-1219/chrome/chrome-behavior.spec.md). Everywhere else the app's meaning stays. The single source stays packages/desktop/src/shared/appChords.ts.
- Rows marked "needs accounts" are built against fakes, per answer 3.
- Features that open shells, files or MCP servers to other devices or to agents (shared terminals, agent-added MCP servers, the MCP gateway) ship off by default, behind an explicit owner setting and the existing pairing and approval gates.

## Rules for every builder
- Repo rules in CLAUDE.md hold: plugins first; no feature code in core files; the UI rules; the e2e/pr spec plus typecheck plus test:scoped. Never use port 4000 or ~/.boathouse / ~/.grokbot-clone. Kill only your own PIDs, never pattern kills. Never git stash.
- The clean base (origin/build fcaede318) was red. Logs of the failures already present are in audit-1219/baseline/ (test-server.log, test-desktop.log, test-daemon.log, test-protocol.log, typecheck.log, e2e-large-dark.log). A failure listed there is not yours. Do not fix it unless your package is about it; the fix/base-green-* and fix/e2e-* branches own those.
- e2e on build today: page-level selectors like `.composer` match two chat panes, because a hidden chat stays mounted. Scope every chat selector to the visible chat.
- Run typecheck, builds, package test suites and Electron only through `sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh <command>`. Single test files and git, grep and read commands do not need it.

## QA skip (owner, 2026-12-19 20:40: "skip qa for now", "just fouccs on implemetnation"). Ended 2026-12-20 02:15: see "QA back on" at the end of this file.
This section overrides the "tests plus an independent review" default and the e2e/pr spec rule until the owner turns QA back on.
- **Paused:** review, audit, probe, capture and e2e work. The stopped runs can resume from cache:
  - base-green wf_8af69817-c85
  - review-open-prs wf_cedf7822-537
  - e2e-roots wf_d71783de-c00
  - design-direction wf_3b4036d5-f6e
  - live-probes wf_31e78a09-5b2
  - audit-round2 wf_1249af79-3b0
- **Builders:**
  - Implement.
  - Run the typecheck of every package you touched. It must add no new errors against origin/build; the base already has known errors.
  - Add at most one small unit test, and only for non-trivial logic.
  - Do not write e2e/pr specs, run Playwright or Electron, take screenshots, or run independent reviews. One exception: visual packages may take a few screenshots of their own work to check that it renders.
- **Merging:**
  - PRs merge right after build, one at a time within each workflow.
  - A merge agent merges origin/build into the branch, resolves conflicts, runs the typecheck, and merges with a merge commit.
  - The PR body says "Merged during the owner's QA skip (2026-12-19); QA pending before install."
- **Record and QA:** every PR merged during the skip gets a line in audit-1219/MERGED-DURING-SKIP.md: number, branch, what it does, and what still needs a check. Before any install, a QA pass covers that list (memory: qa-before-merge-1112).

## Build every row (2026-12-19 21:50, after the owner said "build the t3 and chrome parity packages")
The first round of parity builders (parity-build wf_595374ff-fc9, stopped at 59 of 133) was told to make "the smallest correct implementation". Most of them read that as permission to build a slice: 56 packages left 211 rows out. That was a flaw in the brief, not an owner decision.
- Every row of a package gets built. "Small" applies to the code written for each row (reuse what exists, no needless abstractions), never to how many rows get built.
- These are not reasons to leave a row out:
  - it is cosmetic, niche or low value;
  - it needs markup or component changes, or is not constants-only;
  - it needs its own design (design it from the T3 or Chrome evidence);
  - a test pins the old behaviour (change the test on purpose and say why);
  - the backlog called it optional;
  - an earlier owner cut ("Match T3 fully" overrides it).
- The only acceptable reasons. Each is named in the PR and report as "<row id>: reason <n>, <evidence>":
  1. This file rules the row out (for example Android).
  2. Electron 45 or macOS has no API for it at all. Name the missing API and the workaround tried.
  3. It needs Apple signing, entitlements, provisioning or an outside service that does not exist here. The code path is still built and compiled where possible, off by default and labelled unverified.
  4. Another parity package owns the row and has not merged yet. Name it. If that package merged and missed the row, build the row anyway.
  5. Building it blind would risk a crash, data loss or a security hole. First do one short, isolated live spike, then build the row if the spike shows a safe path. This is the one exception to the QA-skip rule against running Electron: own PORT above 46000, data root and user-data-dir under $TMPDIR, BOATHOUSE_NO_FOCUS=1, through heavy.sh, no Playwright suites, no screenshots.
- Replacement runs:
  - **parity-complete** builds what is missing from the 55 packages the first round finished, on feat/parity-<id>-rest. P98 has no PR, so its run builds the whole package.
  - **parity-full** builds the 74 packages the first round had not finished, completely. For packages a stopped builder had started, it continues on their open PR or worktree.
  - Reports go to audit-1219/parity/<ID>-full.md.
- New worktrees go under personal-agent/wt.noindex/, so Spotlight does not index node_modules.

## Design decisions (from the design briefs in audit-1219/design/, 2026-12-19)
Glass (package G1). Revised 2026-12-19 20:40, after the owner sent a screenshot of Messages on macOS 27 (saved as audit-1219/design/imessage-ref.webp) with "can we lean more into the imessage or apple frosted glass, reflective theme?" and then "maby make that an option to have that". This replaces the earlier restrained-glass decisions.
1. Liquid Glass is an appearance option. The Appearance settings get a "Liquid Glass" switch, on by default, wherever the theme select lives today (S1b moves both to its Appearance page). A "Glass opacity" slider (40-100, default 80) shows only while the switch is on. Both are registry settings with server defaults and validation. With the switch off, today's look stays exactly as it is and none of the new styling applies.
2. With the switch on, in light, dark and midnight (midnight gets a deeper tint, about 85%):
   - Window and sidebar use native NSVisualEffectView vibrancy through the public Electron API, with no private-API addon. The tint is light so the desktop colour shows through the sidebar as it does in Messages. The sidebar runs edge to edge (macOS 27) with no divider line.
   - The Bot rail keeps its classic structure, restyled as glass. This replaces the Messages-style Bot rows of 2026-12-19 (circular avatar, name, preview line, time), which misread the screenshot; see "Rail and tabs (owner, 2026-12-20)" below.
   - Controls become glass: capsule search field and text inputs, and circular icon buttons in the rail and toolbars. Each control gets blur plus saturation and a specular rim: a gradient border, bright along the top edge, fading to clear, with a faint lower edge. A soft inner sheen sits under the rim. The rim and sheen are what make it read as reflective.
   - The composer floats as glass over the transcript, laid out like Messages: a round + button, the capsule field, then round trailing buttons. The chat header floats as a glass bar. The transcript scrolls under both, with a scroll-edge fade.
   - Owner messages are Messages-style accent bubbles: radius about 18, white text that passes 4.5:1. Bot replies stay unbubbled on the solid content area, because long markdown, code and tables need the full column.
   - Content stays solid: the transcript background, messages, cards, code, documents, web pages and settings rows.
   - Popovers, menus, the palette and toasts are glass with about 90% fill, so text stays legible.
   - Tabs take the Apple glass styling too, and keep Chrome's tab behaviour; see "Rail and tabs (owner, 2026-12-20)" below. Until 2026-12-20 the tab strip kept Chrome's solid look, with only the omnibox as a glass capsule.
   - Quick entry gets real native vibrancy in a rounded-rectangle window, replacing today's CSS blur, which has no effect.
3. Reduce Transparency forces the solid look and Increase Contrast strengthens borders. Both apply live: main listens to nativeTheme and updates vibrancy.

Rail and tabs (owner, 2026-12-20). The owner saw the Messages-style rail and said: "the left side tab should still be like the agents and stuff no descriptions i sent that message screenshot for reference for styling", then "the left side bot should still be their icons like grok bot". With a screenshot of the classic rail they added "like this but add the apple styling", and then "also add the apple styling to the tabs aet", read as "as well". The screenshot is saved as audit-1219/design/owner-rail-ref-1220.webp. It shows private messages, so it never goes into the repo, a PR, a log or a review, and its text is never quoted.
1. The Messages screenshot (imessage-ref.webp) is a styling reference only: materials, translucency, rims, bubbles and the composer. It is not a layout for the left side.
2. In both modes the left side is the narrow Bot rail shown in owner-rail-ref-1220.webp:
   - each Bot's own icon, as the Grok bot shows its icon;
   - the selected Bot's rounded-square plate;
   - the divider;
   - the +, apps and owner-initials buttons at the bottom.

   The rail shows no names, preview or description lines, times or row separators. A Bot's name shows on hover through the Tip component, and serves as its accessible label.
3. With Liquid Glass on, the rail gets the Apple styling:
   - native vibrancy, edge to edge, with the desktop colour showing through;
   - glass circular buttons with the specular rim and sheen;
   - the selected Bot's plate as glass with the rim.

   With Liquid Glass off, the rail stays exactly as in the screenshot.
4. With Liquid Glass on, every tab strip gets the Apple glass styling, in the manner of Safari on macOS 27. That covers the browser tabs and any other tab strips, such as stage, coding or terminal tabs.
   - The strip sits on the glass material.
   - The active tab is raised as glass with the rim.
   - Inactive tabs are text on glass.
   - The close and new-tab buttons are glass.

   Chrome's tab behaviour stays: reorder by drag, sizing and overflow, pinned tabs, the close and new-tab buttons, audio and loading indicators, and shortcuts. With Liquid Glass off, tabs stay as they are.
5. Reduce Transparency and Increase Contrast apply to the rail and the tabs, as in item 3 of the Glass list above.
4. No more than 3 CSS blur layers are on screen besides native vibrancy, and no blur animates while idle. No SVG refraction: the rim and sheen carry the reflective look. Refraction can be its own later package if the owner wants more.
5. Tokens are --material-* (per tier and theme), --glass-rim-* and --glass-sheen-*. Radii follow a scale derived from the macOS 27 window corner radius, with concentric inner radii. Windows and Linux use the same tokens about 10 points more opaque and get no native vibrancy.
6. Sizes and colours are measured from the reference screenshot into audit-1219/design/liquid-glass-spec.md. The work splits into four packages:
   - G1a: the option, tokens, vibrancy and glass primitives.
   - G1b: sidebar, Bot list and search.
   - G1c: chat header, composer, bubbles and scroll edge.
   - G1d: overlays, quick entry, browser omnibox and the remaining toolbars.
   G1b, G1c and G1d use only G1a's primitives.
7. Docs and tests change on purpose in the same PRs: a Materials section in docs/ui/REFERENCE.md (pnpm ui:ref) and in docs/ui-rules.md, and design-tokens.test.ts assertions that name the surfaces allowed to blur while the option is on.

Settings (package S1, "copy T3"):
1. Settings becomes a T3-style modal route (/settings/<page>#<row-id>) over the app, with a dimmed backdrop. The content panel stays solid; the nav column and header use the glass material.
2. T3's grouped navigation is the target map. Build now the pages Tabs has features for, in T3's groups and order. Split Appearance out of General. Add a Chat page. Add a Keybindings page (the current list moves there; P18 builds the editor). Add About (version, update check, open-source licenses). Add a Labs page holding the Dev mode switch (the copy still says "Dev mode") and per-feature flags, with a first-visit warning. Parity packages add their own pages in T3's position for that feature. No empty placeholder pages.
3. Every registry setting with a known default gets a per-row reset (undo icon), and there is one "Restore defaults" action with a confirm. Both use a single defaults-diff helper built from the registry.
4. The Settings surface uses T3's metrics, through new tokens rather than hard-coded values: nav 240, content 896 inside the modal, section titles 16/600, row titles 14/500, control widths per the teardown, and T3's search pulse.
5. Autosave everywhere. Search works like T3's, with a deep-link highlight.
6. Scope and inheritance (project, environment) belong to P40, not S1.
7. Tests that pin pages, ids, labels and order (settingsFreeze, settingsRegistry, settingsPages, codeSettingsParity, the e2e settings helper) are updated on purpose in the same PR.
8. Copy the design, write the code. T3 is MIT, so any code copied verbatim needs T3's notice on About > Open source licenses.

Order, under the QA skip:
1. The six ready PRs merge first: #1520, #1517, #1512, #1513, #1518, #1519.
2. G1a and S1a then start in parallel from origin/build.
3. G1b, G1c and G1d follow G1a.
4. S1b follows S1a and G1a. S1b is the new pages, including the Appearance split that holds the Liquid Glass switch and a System theme option.
5. Parity packages gated on S1 or G1 wait for those merges.

The UI review with cards moves to the QA pass. Meanwhile, builders fix obvious visual problems in the surfaces they touch.

## QA back on (2026-12-20 02:15, owner: "You can run QA as well")
This ends the QA skip and replaces the short pre-install gate.
- Before the install, a full QA round runs on origin/build after the parity and native-Mac merges are in. It covers:
  - every line of MERGED-DURING-SKIP.md, grouped by area, with e2e specs, screenshots and a batched independent review per area;
  - live coding runs with the real claude and codex CLIs in throwaway repos with no real remotes, inside the $10 cap;
  - a security pass over the trust-boundary merges (browser relay, MCP OAuth and CIMD, plugins, remote access, Bot computers);
  - a scan for selectors removed from the shared stylesheets while their class names are still in use;
  - the card UI review, which is part of the native-Mac audit.
  The plan is audit-1219/qa/QA-PLAN.md.
- Parity builders already running finish under their current brief. New parity builders keep the light rule (typecheck and unit tests; Electron only for a reason-5 spike) so the machine stays responsive. The QA round does their e2e and screenshots.
- Native-Mac packages are visual work. Each one takes before and after screenshots of its own surfaces through heavy.sh, and passes a design review before it merges.
- The paused runs listed under "QA skip" fold into the QA round, unless QA-PLAN.md says to resume one.

## Native Mac look (2026-12-20 02:15, owner: "I also want UI fixes so it looks like a native Mac app")
- Goal: someone who lives in Finder, Messages, Mail, Notes, Xcode and System Settings cannot tell from looks or behaviour that Tabs is a web app. The scope is window chrome, menus and context menus, typography, colour, controls, layout, motion, and pointer and keyboard behaviour, in light and dark, with Liquid Glass on and off.
- Reconciled with the earlier decisions:
  - Liquid Glass stays an option, on by default. With it off, Tabs is still native: system type, system colours and accent, native-sized controls, native menus.
  - The browser area keeps Chrome's layout, metrics and behaviour (tabs, omnibox, menus), drawn with macOS materials, type and controls.
  - Settings keep T3's structure and modal route, drawn natively.
  - Shortcuts stay in appChords.ts. Standard macOS menu items and shortcuts are added wherever they do not collide.
  - Public Electron APIs only, as in G1. No private-API addons.
- Spec: audit-1219/native-mac/NATIVE-MAC.md (rows NM-*). The card UI review is audit-1219/native-mac/cards.html. "Build every row" applies to these packages too.

## Bot computers and models (owner, 2026-12-20)
The owner's words: "speed isn't really an issue for the bot computers"; asked what Freefall should add, "No just for full control of bot computers"; then "This platform should also be model agnostic".
1. Live or realtime mode for Bot computers is dropped. Its only point was speed.
2. Full control: a Bot can use its whole computer, meaning every app, window, file, the terminal and the browser, not only Chromium, and can keep going on long tasks. Freefall is the reference for scope only. No Freefall code or binaries (refs rule).
3. Model agnostic: features are gated on what a model can do (tool calling, image input, context size), never on its provider or name. A model with no image input drives the computer through the text accessibility tree; a model with image input also gets screenshots. BC-1 is the first step (the screen for every vision model).
4. The safety stops stay under full control: confirm before login, payment and send; no typing into password fields; owner take-over and Stop; audit; taint. The box keeps its hardening (no-new-privileges, dropped capabilities) and gets no sudo.
5. Designs: audit-1219/design/model-agnostic.md (packages MA-*) and audit-1219/design/bot-full-control.md (packages BC-2 onward), from the audit in design/agnostic-1220/. Packages are in PACKAGES-R1.md; wave A (MA-1, MA-2, BC-2) started as wf_3f1702cc-5d9.
6. Calls taken from the designs' open lists (main session, reversible):
   - No root path for the Bot, so no apt installs. Root in the box could read the browser profile in /home/chrome, and the Apple backend drops no-new-privileges. User-space installs (pip --user, npm) work, and image :3 carries the common tools. This replaces the earlier idea of a server-run root install.
   - A login click by the computer tool under Skip is refused, with a pointer to request_handoff (BC-2).
   - No GUI LibreOffice in the image for now (+300 MB).
   - Cursor and grok are not excluded by name. With no image input, they drive in text tree mode like any other model (BC-5). Their live round trip is a manual QA check.
   - Grant lengths 5, 15, 30 or 60 minutes; action cap 60 by default, owner can choose 150, 300 or 600, ceiling 1000.
   - The "Test this model" probe is a Dev mode button only. Web search without a Brave key gets a hint, not a keyless scraper.
   - The 2026-11-28 cut of pasted API-key providers (PR #1263) stands. MA-2 only makes the existing "Other server" route work with hosted OpenAI-compatible endpoints (one endpoint; OpenRouter alone reaches most models). Adding several hosted endpoints at once is an open owner question.
7. Testing policy (main session): package fixers and reviewers run the typecheck and `pnpm test:scoped --no-e2e` (the repo's per-PR rule), plus a package's full suite only when they change core or shared plumbing. Full suites run on each merge batch in the integration check. Reason: full suites per package filled heavy.sh with 16 to 18 waiting jobs.

## General purpose by default, integrations, ⌘B (owner, 2026-12-20 evening)
The owner wrote, in order:
- "did you make the change that we should keep the old command b tab?"
- "also by default this hould bea a general purpose agent put pr's only in coding tabs plz"
- "also can we add integrations to slack, notion, linear, etc?"

1. **⌘B.**
   - **What we found.** No record of this request survives: the transcript before 18:53 on 12-20 was lost in the incident. On origin/build, ⌘B still hides and shows the sidebar. Since NM-C (#1777), the View menu shows ⌃⌘S for the same item.
   - **History.** The owner's own November work moved ⌘B from stepping full, icons and hidden (b2c58bbdf, 11-18) to a plain hide or show (e4c450af4, 11-26).
   - **Main session's call: package KB-1.** The menu shows ⌘B again, and ⌃⌘S stays as a silent second key.
   - **The other reading.** If "the old command b tab" means the old left rail, that is LG-RAIL, which is built and in review.
   - **Open:** ask the owner which one they meant, if KB-1 does not settle it.
2. **General purpose by default.**
   - Tabs starts as a general-purpose agent: chat, research, browsing and its computer.
   - Pull-request surfaces, and the coding tools behind them, show only in coding tabs.
   - Existing Bots, threads and coding sessions keep working, and nothing is deleted.
   - Audit and design run in wf_8584cb26-5da (design/general-purpose.md, then the GP packages).
3. **Integrations: yes.** They are built on the MCP support Tabs already has:
   - a curated catalog with one-click connect, using OAuth in the system browser;
   - plugin-first;
   - no pasted secrets where OAuth exists;
   - model agnostic;
   - per-action approval for send, post, delete, invite and pay;
   - results treated as untrusted content;
   - sign-in is always the owner's own action.

   A service whose hosted server is closed to third-party apps is an owner decision. Audit, research and design run in wf_8584cb26-5da (design/integrations.md, then the INT packages, with worktrees named intg-<n>).

## GP and INT design calls (main session, 2026-12-20 night)
Both designs were fact-checked (4 major issues each) and revised: all issues were taken and none declined. The main session read the revisions and makes these calls.

**General purpose (design/general-purpose.md):**
1. The owner's stored Bots are not rewritten. A one-time toast offers "Make Tabby general", which the owner clicks.
2. The per-session Pull request view loses its Dev-mode gate, so PRs show in coding tabs.
3. iOS hides only the PR and coding rows until coding is in use, and keeps the Work tab.
4. The Claude Code card stays in Settings > Connections.

**Integrations (design/integrations.md):**
- **D1, Slack.** Slack's hosted MCP server accepts only Marketplace-listed or internal apps.
  - Release 1 ships a guided bring-your-own-app card: the owner pastes a Slack app manifest into Slack's own create-app page, and the client secret is sealed.
  - A Slack Marketplace listing is not started. It is a business action for the owner, later.
- **D2, client metadata document.** Real services use DCR until the owner chooses to publish a client metadata document at a public https URL. Publishing is outward-facing, so it is the owner's call and does not block anything.
- **D3.** No vendor app registrations, such as Asana, HubSpot, Google verification or Microsoft Entra.
- **D4.**
  - OAuth wherever the vendor offers it.
  - The GitHub token entry stays, because no OAuth path is confirmed.
  - Only catalog suggestions that OAuth entries replace are removed. Stored servers and tokens are never deleted.
- **D5, D6, D7, D8, D9, D11, D12, D14:** the design's recommended defaults:
  - D5: under Skip, delete, invite and share still ask.
  - D6: reads run without a card only when trusted, and still taint.
  - D7: MCP is canonical for chat Bots, and the Issues plugin is unchanged.
  - D8: an explicit "Turn on for" choice, with New Bots Off.
  - D9: coding tabs get reads only, through the gateway.
  - D11: existing marks and favicons only.
  - D12: no phone sign-in.
  - D14: Atlassian, Figma, Microsoft 365, Asana and HubSpot are listed with their blockers and not offered.
- **D10.** Bundled catalog only. INT-9 (signed updates, registry discovery) is deferred and not queued.
- **D13.** Manual QA against real Notion, Linear, Sentry and Airtable uses throwaway workspaces, with the owner doing the sign-ins. It goes in the final QA round.

## Scheduling and merge calls (main session, 2026-12-20 night)
1. **Stacking covers every chain.** The rule "Order: stacked" (PACKAGES-R1.md) now applies to the MA and BC chain and the native-Mac chain as well as GP and INT. A package starts when its dependencies pass review, not when they merge. BC-5 waits for MA-3 as well as BC-4.
2. **A scheduler starts packages, not the main session.**
   - recovery/workflows/dag-r1.js takes a dependency graph. It starts each package as soon as its dependencies inside the run finish with "pass", through resume-r1.js.
   - For packages running in other workflows, or already passed, one waiter agent runs tools/waitpass.mjs. The script is read-only: it reads the newest review file and compares its head with the branch.
   - A package whose dependency fails is skipped and logged, and the main session decides.
   - Three runs started at about 20:30: MA/BC (wf_9944b577-15b), GP/INT (wf_60181f9e-d41) and native Mac (wf_130283b4-840). MA-3 and BC-3 started at once.
   - Why: packages that passed inside multi-package workflows sat unnoticed until the whole workflow ended. MA-1 and BC-2 had passed hours before the main session saw them.
3. **INT-1222 reuses the tested base.** origin/build 68a506a21 has the exact tree INT-1221 tested as its merged tree. So the base suites are not run again: the merged tree is compared with INT-1221's merged results, and re-runs use the int-1221 worktree. This halves the CPU cost of a merge-batch test. An independent verifier agent checks the report against git and the logs, and re-runs up to eight failures.
4. **The INT-1222 batch** is ten packages in this order: QF-K #1792, QF-F2 #1780, QF-I #1793, QF-J #1794, BH-3 #1795, BC-1 #1790, BC-2 #1796, MA-1 #1797, NM-A2 #1791 and NM-D1 #1785. All ten passed review at their current heads. The read-only check found no conflicts against build or between any two of them.
5. **QF-H waits for INT-1222 to merge.** fix/qa-qf-h conflicts in main/ipc.ts with build and with NM-D1. One fix round after INT-1222 merges, merging origin/build once, costs one review instead of two.
6. **QF-K rule slip.** The fix-2 agent appended notes to two markdown files with `printf >>` after the guard went live. The text was plain notes, so there is no harm. The guard stays as it is: blocking every append redirect would block ordinary `>> log` lines. Briefs keep the Write/Edit rule.
7. **QF-K's .github edits** wait for the owner, in recovery/patches/QF-K-workflows.patch. They need a token with the workflow scope, and Actions is blocked by billing anyway.

## Tab completion calls (main session, 2026-12-20 night)
Source: the owner's "can we also add the tab auto complete function for like the next line please".
- **Inputs.** The design is design/tab-complete.md, built on design/tab-1220/1-today.md (audit) and 2-research.md (research).
- **The fact-check** (tab-1220/3-check.md) said "changes", with 5 major and 9 minor items. The revision took all of them, apart from one option within major 2, which it left as owner decision 12.5.
- **The main session read the revised design in full and accepts it, with these calls.** Each is a reversible product default. The owner can override any of them.
1. **12.1, no silent cloud model.** Auto resolves only to a local runtime (Ollama, llama.cpp) or to nothing. A hosted model needs one explicit pick, with the provider named in the confirmation. Why: "on by default" must never mean that drafts go to a company the owner did not choose for this.
2. **12.2, the Claude plan, Cursor and Grok clients** are listed but disabled for completions, each with its reason: they spawn a CLI per call, or allow only attended use. The default daily limit is US$1.00, and 0 turns it off. The failsafe is 1,500 requests a day.
3. **12.3, terminal history** comes only from commands run in Tabs' own terminal tabs. The shell's history file is never read, because it can hold secrets typed on a command line.
4. **12.4, iOS** is out of this plan.
5. **12.5, day one with the Claude plan only:** option (a), the quiet one-click hint, and no slow plan model (option (b) declined). Option (c), the ChatGPT login, is changed as follows:
   - A model the owner picks explicitly always gets automatic requests.
   - The rolling-p50 rule (pause after 20 requests if p50 is over 1.5 s) is the only automatic pause.
   - "slow" is a badge: such a model is kept out of Auto and out of the one-click hint until real use or the Dev mode "Test this model" button measures it fast.
   - The owner-run latency script in TAB-2 is dropped, because in-product measurement replaces it. So a ChatGPT-login owner can turn completion on with one pick and run no script.
6. **The "off" state links to help.** When Auto finds nothing, the Settings section and the hint link to a short help page, written by TAB-10, on running a small local code model. Nothing is installed for the owner.
7. **TAB-2 is split, so the long chain does not wait for MA-2.**
   - TAB-2 is the generic hooks: the CompletionRequest and canComplete contract on the clients, SILENT_BUDGET_SOURCES, and the ctx exposure. It also gives the local client a chat-completions complete() in a new sibling file, S/plugins/local/complete.ts, with no runtime.ts edits. It is stacked on QF-I, which also edits claude.ts.
   - TAB-2b is native fill-in-the-middle for local runtimes (Ollama suffix, llama.cpp /infill, /v1/completions with suffix), probed from MA-2's resolveBase. It follows TAB-2 and MA-2.
8. **TAB-6 waits only for TAB-3 and TAB-4,** not for the nine Settings owners to merge. Its core edits are one `Placed place="chat"` line and additive registry rows. It merges origin/build before review and resolves those small conflicts, as every other package does. Without this, TAB-6 would wait about a day for INT-5.
9. **Field-scoped keys** (Tab, ⌘→, Esc and ⌥\ inside a text field) live in one new list, D/shared/fieldChords.ts. appChords.ts is for window-level chords and says composer-scoped keys are not in it. So the fieldChords.ts list is the single home for field keys, not "a second shortcut list". TAB-1 also owns a type-level `place: 'chat'` on SettingsContribution if pluginHost.ts lacks it. TAB-6 owns the Settings.tsx line.
10. **TAB-9** (terminal model suggestions, which need shell integration in the owner's login shell) is deferred and not queued. It is beyond the request, and it would change the owner's shell setup.
11. **Order, stacked.**
    - TAB-1 and TAB-2 start now.
    - TAB-2b follows TAB-2 and MA-2. TAB-3 follows TAB-2.
    - TAB-4 follows TAB-1 and TAB-3. TAB-5 follows TAB-1 and TAB-4. TAB-6 follows TAB-3 and TAB-4.
    - TAB-7 follows TAB-5 and TAB-6. TAB-8 follows TAB-1 and TAB-6.
    - TAB-10 follows TAB-2b, TAB-5, TAB-6, TAB-7 and TAB-8.
    - Each package runs its own new e2e spec files through heavy.sh, with its own PORT, data root and user-data-dir, never the whole e2e suite.

## Night calls (main session, 2026-12-20, about 20:00)
1. **LG-RAIL is held back,** although review 2 passed at a6fb9a5c5.
   - Before showing the owner, the main session opened the after shots and found three problems:
     - the "Machine overloaded" banner spills out of the rail in every mode: its text is clipped at the window edge, and it covers chat content and a Bot tile;
     - in short windows the footer pushes the bell out of view and hides the active Bot;
     - the crew tile has a truncated text label.
   - The review file is native-mac/reviews/LG-RAIL-main.md. Fix round 3 runs as wf_804a9939-4d0. The owner sees the shots after it passes.
   - feat/lg-rail a6fb9a5c5 was pushed (it had failed earlier on DNS).
2. **pkg-review.md now requires every after shot to be opened,** with an overflow, clipping and overlap check, plus a smallest-window shot and any banner the surface can show. This is a reviewer gap, closed for all UI packages from now on.
3. **Base green restarted as six packages** (wf_1aa65c94-aa5; PACKAGES-R1.md "Base green").
   - Build fails 34 desktop, 77 server and 1 daemon unit tests, and e2e specs that import settingsNav do not load under Node 22.23.5.
   - The 12-19 base-green run was lost in the incident, and four WIP snapshot branches remain.
   - Why now: every review and INT run compares failure names against this noise. Twelve of the server failures guard approvals, scopes and owner-only rules, so they may hide real security regressions (BG-SV2 treats them that way).
   - The failing-name lists are frozen in baseline/build-68a506a21/.
4. **Passed and waiting for the next batch (INT-1223):**
   - QF-M f2eca387d (review 2);
   - MA-2 862729add (review 3);
   - GP-1 7ac73e8ed (review 2);
   - QF-H, after its build-merge round;
   - QF-E2, when round 2 passes;
   - LG-RAIL, after round 3.

   QF-B and QF-L were already merged.

## Parity check and late passes (main session, 2026-12-20, evening, before 21:00)

1. **Parity packages are all merged (checked against git, not against notes).** Every package heading in PARITY-BACKLOG.md and PARITY-BACKLOG-2.md (135 ids) was matched to a merge commit on origin/build 68a506a21. 133 have one. The two without are P05 (split into P05a, P05b and P05c, which are merged) and P80 (left out on purpose, covered by MCP-APPS). 55 packages landed in two PRs: a first slice, then a "-rest" PR with the remaining rows (for example P01 #1606 and #1632). Script: the main session's paritymerged.mjs.
2. **A merged package is not proof that its rows work, so every gap row is being checked again against build 68a506a21.** Runs:
   - wf_8d3972c8-b52 for the 10 T3 areas, in 5 batches;
   - wf_dff371be-d1d for chrome-behavior, chrome-visual and the T3 upstream drift since commit 338f08bc9e (12-19).
   - Each batch has a classify agent (DONE, DONE_RED, DONE_UNTESTED, PARTIAL, MISSING, DECLINED, NO_PACKAGE_BY_DESIGN or NEEDS_REAL_ACCOUNT, with file:line and test evidence), then an independent checker that tries to refute every non-DONE row, every thin DONE row and every fourth DONE row.
   - Reports go in parity/verify-1220/.
   - Rows that come back MISSING, PARTIAL or DONE_RED become fix packages. New T3 features marked NEW_GAP become parity packages. Both are judged by the main session first.
3. **More passes:**
   - QF-H r6 (d35808383);
   - NM-D1 r3 (e1f9851b9, already in INT-1222);
   - KB-1 r3 (a3136db29, the ⌘B change);
   - GP-3 r2 (185dd8aee, per-Bot coding tools gate);
   - TAB-1 r1 (150a6ff29).

   The INT-1223 candidates are now QF-M, MA-2, GP-1, GP-3, KB-1 and TAB-1, plus QF-H after its merge round. QF-H-6.md puts its verdict on line 3, not line 2, so waitpass and qstatus do not count it. That does not matter: QF-H needs a new review after its merge round anyway.
4. **Prompt-budget tests fell through.** BG-SV3 left out the two prompt-budget tests because GP-3 owned them. GP-3 lowers the prompt size, but it leaves the stale 16965 ceiling red on purpose, as its PR body notes. Follow-up: once GP-3 merges, a small base-green package rechecks the ceiling. Raise it only to a size the parity work justifies, and record the decision; never raise it just to the measured number.
5. **Rule slip:** the QF-H fix agent appended to a test file with printf. The guard did not block it, and the content was corrected with Edit. This is recorded with the earlier slips (MA-1, MA-2, QF-B, QF-L).

## Guard: round 9 installed, one final round (main session, 2026-12-20, evening, before 21:00)

1. **Fix 9 is installed.** wf_84a7d8ee-d85 ran fix 8, red-team round 9 (bypass: 4 major and 6 minor findings; false positives: pass) and fix 9.
   - Before installing, the main session re-ran the dev copy in-process: 7708 cases (6089 block, 1619 allow), all passed. tool-guard.sh and tool-guard.mjs are unchanged, so the launcher path is the same.
   - It was installed by copying over the old files; `diff -rq` showed them identical. The probe token is blocked, and the live copy passes all 7708 cases in-process.
2. **Not a residual:** fix 9 listed "hook time-out is a fail-open path" (R9-10). It is not, here: the hook entry in .claude/settings.json has timeout 10 and onFailure block, and the guard's own 5 s budget also blocks.
3. **Checked before installing:** fix 9 reads every script file named on a command line. Interpreter files are flagged only when they both use an exec API and hold destructive text. Project test files (name.test.ts or name.spec.js under the project folder, which includes the wt.noindex worktrees) are exempt, so app test runs are not blocked.
4. **Behaviour changes now live:**
   - anything that mentions localhost:4000 or port 4000 blocks (owner rule);
   - BOATHOUSE_DATA_ROOT pointing at ~/.boathouse blocks;
   - `pnpm package` blocks;
   - a HOME override followed by git, a shell, ssh or a package manager on the same line blocks;
   - PYTHONPATH, NODE_PATH and XDG_CONFIG_HOME outside the project block.
5. **This reverses the 12-20 19:20 call ("round 9, then stop") for one more round.** Round 10 runs as wf_38574169-8af with three lenses:
   - a bypass hunter weighted toward accidental agent mistakes;
   - a false-positive hunter on a fresh harvest of the commands workflow agents actually ran in the last 24 hours;
   - a code review of the round-9 code;
   - then fix 10.

   Why: fix 9's broader rules are live now and touch every agent, so a false-positive check against today's real commands and a review of the new code are needed before more work runs on them. **Round 10 is the last red-team round whatever it finds:** install fix 10, then change the guard only for real incidents or real false positives.
6. **Left open on purpose, all in the README known limits:**
   - MCP file tools are outside the hook's tool list;
   - rm -rf 2 levels under the project is blocked by design;
   - bare `env | grep` blocks;
   - destructive text inside sed or grep arguments blocks;
   - sed -i followed by running the file on the same line blocks;
   - not covered: docker system prune, xcrun simctl erase, brew cleanup --prune=all, vercel env pull, npx rm-rf;
   - not covered: other apps' data stores (Cursor or VS Code state, 1Password, Notes, Mail).
7. **Rule slip:** the fix-9 agent used one `sed -i` edit on lib/rules.mjs instead of Edit. Recorded.

## Parity re-check results (main session, 2026-12-20, about 20:55)

1. **Merged verdicts for all 845 rows**, where the checker's status wins on a disagreement (parity/verify-1220/merged-rows.json, made by the main session's paritymerge.mjs):

   | Status | Rows |
   |---|---|
   | DONE | 492 |
   | DONE_UNTESTED | 175 |
   | DONE_RED | 9 |
   | PARTIAL | 90 |
   | MISSING | 11 |
   | DECLINED | 10 |
   | NO_PACKAGE_BY_DESIGN | 22 |
   | NEEDS_REAL_ACCOUNT | 36 |

   Checkers downgraded 22 of the 272 DONE rows they looked at (8%). By batch: T3 4 to 14%, Chrome behaviour 6%, Chrome visual 2 of 8.
2. **Second pass on the 233 DONE rows nobody checked:** wf_6401488f-444, one checker per batch, inputs in parity/verify-1220/pass2/. At 8% about 10 to 20 more partial rows are expected.
   - **Result, about 21:05: 113 of 233 overturned (48%), not the 10 to 20 expected.** By batch: Chrome visual 12 of 18, T3 remote and settings 7 of 11, Chrome behaviour 28 of 45, T3 git and providers 18 of 32, T3 automation and threads 26 of 53, T3 composer and terminal 13 of 40, T3 browser and shell 9 of 34.
   - **The main session confirmed two overturns in the code:**
     - composer-chat-28: protocol index.ts:777 has `richComposer: false`, "off until QA";
     - chrome-behavior-012: appMenu.ts:150 Stop has no accelerator, and ⌘. is the run-stop chord in appChords.ts:7.

     The first-round checkers were lenient.
   - **Totals after pass 2 (merged-rows-2.json):**

     | Status | Rows |
     |---|---|
     | DONE | 379 |
     | DONE_UNTESTED | 204 |
     | DONE_RED | 10 |
     | PARTIAL | 169 |
     | MISSING | 11 |
     | DECLINED | 10 |
     | NO_PACKAGE_BY_DESIGN | 22 |
     | NEEDS_REAL_ACCOUNT | 40 |
   - **Pass 3:** wf_dbede074-968 re-checks the 259 DONE rows that only a first-round checker confirmed (parity/verify-1220/pass3/). Its prompt adds one rule: mark a row PARTIAL only for behaviour the row itself describes, never for features the row does not mention.
   - **Some PARTIAL sub-items are not worth building:** Cast, an extensions menu, JavaScript from Apple Events, Translate, install icons and Google services. The fix-package design must mark each sub-item as either to build or not applicable, with a reason, and the main session judges them.
   - **Deep T3 change pass (wf_38547bf7-805, done about 21:10).** It read all 491 commits, each diff checked against Tabs, then a checker reviewed the calls. After the checker, 110 items need action:

     | Kind | Medium | Low | Raised by the checker | Total |
     |---|---|---|---|---|
     | New gaps | 5 | 44 | 3 | 52 |
     | Same bug as T3 fixed | 12 | 43 | 3 | 58 |

     16 more turned out to be covered already. The list is parity/verify-1220/t3-drift-final.json, made by the main session's driftsum.mjs, which also keeps the checker's additions.
     - Medium items include: archived-search word matching; PR merge actions that ignore mergeability; Stop not ending subagents; terminal links with spaces; dictation replacing a selected draft; locale digits in sizes and durations; an MCP OAuth refresh versus sign-out race; cleanup removing live checkpoints; a branch-switch refusal in subfolders; the full Branch Picker; attachment text for RTF, ODT, EPUB and ipynb; and the composer "Add a secret".
     - All of them go into the same fix-package design as the parity rows, once pass 3 is in.
3. **The main session spot-checked three checker claims, and all three are true:**
   - chrome-behavior-013: WebTab.tsx:269 maps the menu Home and ⌘⇧H to new-tab and ignores the homepage setting;
   - chrome-visual-051: the joined active-tab rule targets `:is(.bs-list, .bs-bot-list) > .bs-tab.on`, but user-group tabs sit inside `.bs-ug`;
   - chrome-behavior-018: its red test (webGuard "every app shortcut leaves a page") is in bg-dl.names, so BG-DL fixes it.
4. **Chrome sizes are real gaps, not style choices.** DECISIONS says "Chrome's numbers win" and "Chrome pixel parity: yes", and NATIVE-MAC.md keeps Chrome's layout, metrics and behaviour in the browser area. So the chrome-visual PARTIAL rows are gaps: close button, hover card, find bar, link bubble, tab motion and easing.
   - Their files (toprail.css, browserstrip.css, stage.css, motion.css) are being changed now by LG-TABS and NM-S1. The fix package stacks after both.
5. **My call:** chrome-visual-066 (the divider before extensions) and 069 (the extensions puzzle button) are declined. Tabs has no extension host, and building one is a separate feature, not browsing parity. chrome-visual-070 (the toolbar profile chip) is built together with chrome-behavior-032 (a Profiles menu in the menu bar).
6. **The first T3 drift pass is not trusted.** It classified 491 commits from their subjects alone, and it called three areas NOT_APPLICABLE that Tabs has:
   - the forge adapters (GitLab, Bitbucket, Azure DevOps, Forgejo);
   - the ACP, OpenCode and Cursor engines;
   - the Shortcuts page.

   The deep pass wf_38547bf7-805 has 8 chunks (drift-chunks/). Each chunk has an agent that reads every diff and checks Tabs for the same bug (SAME_BUG), then a checker.
7. **Next:** when pass 2 and the deep drift finish, a design workflow groups the PARTIAL, MISSING, NEW_GAP and SAME_BUG items into fix packages, and the DONE_UNTESTED rows into test packages. It avoids files that in-flight packages hold. The main session judges it before anything is built. NEEDS_REAL_ACCOUNT rows (36) go on the owner's manual QA list.

## Rail foot, and models and orchestration settings (owner, 2026-12-20, about 21:05)

The owner wrote:
- "also for buttons on bottom left just have the settings, library and plus no need for anyhting else"
- "also look at t3 settings and le'ts do the same for auto connecting models and changing settings for the orchestration layer"

1. **The rail foot is +, Library and Settings, with glass on and off.** LG-RAIL does it as LGR-7; the spec section is "Owner change: the foot has three buttons". Each removed item gets a home:
   - Search: its shortcut plus a menu item.
   - Pull requests and Issues: coding tabs, through GP-5.
   - Usage: Settings > Models, which already opens it.
   - Update: "Check for Updates…" plus a badge dot on Settings.
   - The `rail-nav` plugin slot and the Waiting bell: Bot tile marks, the Dock count, and a Window-menu item if the list has no other door.
   - The More menu and the footer-link switches are deleted.

   The memory-pressure notice stays, because it is a notice, not a button.
   - LG-RAIL takes over GP-4's footer part (design/general-purpose.md and PACKAGES-R1.md are updated). LG-RAIL merges only after GP-5, so the all-PRs and all-Issues pages keep a door.
   - **My call:** the change applies with glass off too. The foot is one piece of code, and the owner asked for exactly three buttons.
   - LG-RAIL fix round 3 (wf_804a9939-4d0) was mid-run when this arrived and is not stopped. Review 3 judges against the updated spec, and fix 4 builds the foot.
2. **Models and orchestration settings, my reading:** Tabs should do what T3 Code's settings do for providers and models:
   - It finds and connects every model source it can by itself: installed coding CLIs and their signed-in state, local model servers, and keys already given to Tabs.
   - It shows each source's state as T3 does.
   - The owner can change the orchestration layer's settings in one place: the model that plans and delegates, the defaults for delegated coding work, and limits.

   Auto-connect never signs in for the owner and never reads credential files. It never switches a Bot or the orchestration layer to a different paid route, and never starts spending on its own.
   - wf_94d30e47-388 inventories T3's settings and Tabs's current ones, writes design/models-orchestration-settings.md (packages MOS-1 and up), and has a reviewer check it, with one revise round if needed. The design settles overlaps with MA-3 to MA-6, GP-2, GP-5, LG-RAIL and NM-S1. The main session judges it before the packages go into PKGS.

## INT-1222 result: 8 merge, 2 held (main session, 2026-12-20, about 21:25)

1. **INT-1222** (wf_2bb4cc8a-45e; recovery/INT-1222.md): all 10 merged cleanly, typecheck had 0 errors in every package, and the independent verifier agrees. Two packages are regressions:
   - **NM-D1:** privateAllow.test.ts and privatePopupAllow.test.ts fail. Their module mock of main/window.ts has no `windowBg`, which NM-D1's popups.ts now imports.
   - **QF-I:** i18n.test.ts fails. QF-I changed an English string in Usage.tsx and updated only es.json. Also, its new `Intl.DateTimeFormat` line in lib/usageView.ts:17 trips NM-A2's G-23 guard, whose baseline NM-A2 sets to `{}`.

   The 6 server names that failed only on the merged tree pass alone on it; they failed from load.
2. **Merged now, in INT order, at their tested heads, as merge commits:**
   - QF-K #1792
   - QF-F2 #1780
   - QF-J #1794
   - BH-3 #1795
   - BC-1 #1790
   - BC-2 #1796
   - MA-1 #1797
   - NM-A2 #1791
3. **Why these 8 merge without a fresh INT of exactly these 8 (my call).** The held packages share files with them:
   - QF-I shares loop.ts with BC-1 and slots.ts with BC-2.
   - NM-D1 shares protocol index.ts with QF-F2, ipc.ts with QF-J, settings.ts with MA-1, and with NM-A2: preload/index.ts, context.tsx, openbot.css, Settings.tsx and the guard baseline.

   Every merge was clean. The held packages' shared-registry edits only tighten their own baseline entries (NM-D1: popups.ts and snapShot.ts) or add their own es.json strings. Each safe package was built off build, without the held hunks. For these 8 to fail without the held two, a held hunk would have to be masking a failure between two safe packages. No held hunk is a mock, a shim or a loosened baseline.
   - The empirical check of this exact tree is INT-1223. Its brief must run base suites on the new build, which is no longer a tested tree, and fix forward anything new.
4. **Held for fix rounds:**
   - **NM-D1:** add `windowBg` to the window.ts mocks in the two tests (and any other test that mocks ./window); merge build first.
   - **QF-I:** merge build first (it now has NM-A2). Put the changed string's key in en.json and all 9 shipped locales. Make the usageView.ts time format pass G-23: use the time helper NM-A2 sanctions rather than a guard exemption, unless no helper fits.

   Both go into INT-1223.
5. **BH-3's WIP snapshot commit** def30fb86 ("WIP snapshot: health-3 (backup 2026-12-20)") stays in history, because this repo never rebases. Its content is part of BH-3's reviewed tree.
6. **The merges are verified:** origin/build is bf76608f6. The 8 first-parent merges have the expected parents, and for each one, `git merge-tree --write-tree` of its two parents gives exactly the merge's tree.
7. **The fix rounds for the two held packages:**
   - NM-D1 and QF-I run as wf_fabb07b2-c0d. The notes they fix from are native-mac/reviews/NM-D1-int1222.md and qa/reviews/QF-I-int1222.md.
   - QF-H waits until NM-D1 has merged. A merge-tree check shows QF-H conflicts in main/ipc.ts with build (QF-J) and also with NM-D1. Its merge round (QF-H-merge.md, fixRound 7) resolves ipc.ts once, against both.
   - NM-D1 and QF-I merge clean with build and with each other.

## Parity after pass 3 (main session, 2026-12-20, about 21:35)

1. **Pass 3** (wf_dbede074-968) overturned 99 of the 259 DONE rows that only a first-round checker had confirmed (38%). Every row first marked DONE has now been through a strict checker.
2. **Totals** (parity/verify-1220/merged-rows-3.json):

   | Status | Rows |
   |---|---|
   | DONE | 280 |
   | DONE_UNTESTED | 234 |
   | DONE_RED | 11 |
   | PARTIAL | 236 |
   | MISSING | 11 |
   | DECLINED | 10 |
   | NO_PACKAGE_BY_DESIGN | 22 |
   | NEEDS_REAL_ACCOUNT | 41 |

   With the 110 T3 change items, 368 gaps need fix packages and 234 rows need test packages.
3. **No extra strict pass on DONE_UNTESTED rows:** the test packages check them. Each one writes the test the row describes, and builds any behaviour the test shows is missing.
4. **The fix design runs in two workflows, each under 10 agents.**
   - **A (wf_38490a62-9c8, writes parity/fix-design/<group>.md):** a router assigns each T3 change item to one of 8 area groups. Then 8 area designers, reading at bf76608f6, check each gap, call each sub-item build or not applicable with a reason, and group the items into fix packages and test packages. Each package lists its files and the in-flight packages it waits for (parity/verify-1220/inflight-files.json lists 27 in-flight branches and their files).
   - **B:** after the main session checks coverage with a script, a merger settles overlaps between groups and orders the work in waves, and a reviewer attacks the result.
5. **Design A result (main session, about 21:55):**
   - **Size:** 132 packages: 105 fix and 27 test.
   - **Coverage:** a script found every required row (492) and every T3 change item (110) covered, by a package, a not-applicable call or an already-fixed call (parity/fix-design/coverage-a.json).
   - **Dry run:** waves.mjs (audit-1219/tools) gives 17 waves at 14 per wave. 124 packages are gated on outside packages, because they share files with one of 27 in-flight branches or wait on a queued package.
6. **Not-applicable calls, judged by the main session:**
   - **Accepted:** all 73 calls except the four below. Each one rests on DECISIONS, on Tabs being Mac-only, on a missing outside service (relay, Safe Browsing, Google account, Cast, Translate, a feedback endpoint), or on a safety rule. Safety rules include: no model-spending action reachable from an agent tool on the PR page, never reading CLI auth files, and refusing file: pages.
   - **Overturned (1), providers-62 (speech post-processing model override):** build it. It goes in the composer group's dictation package.
   - **Overturned (2), settings-misc-29 (the add-a-custom-text-generator UI):** the owner's request at 21:05 to match T3's model settings may supersede the 2026-11-28 cut. So the models and orchestration settings (MOS) design decides it, not the parity plan.
   - **Overturned (3), composer-chat-55 and composer-chat-58 (more local speech model families, and local neural voices):** build them, because the owner said to match T3 fully.
     - They form one late, design-first package. Its first step checks whether the existing local runtime can host the models.
     - It needs no signing or packaging steps. Models download only when the owner turns one on.
   - **Overturned (4), providers-28 (notices when a model needs a newer CLI):** build it as a small item in the provider-updates package.
   - **Not built; listed as owner options:**
     - Guest sharing, because it needs a hosted relay.
     - Drag-to-link on the environments map, because the row itself calls it optional.
   - **Accepted, with a note:** composer-chat-30 (T3's upload caps). Tabs has no caps on purpose (lib/uploads.ts). No caps does everything caps allow, so nothing is missing.
7. **The 48 already-fixed claims cite file:line.** Most say only a test is missing, and they route that test to a test package. Design B's reviewers check each claim against the code.
8. **Design B** (merger plus reviewers) writes parity/fix-design/plan.json and PLAN.md. The main session checks it with audit-1219/tools/plancov.mjs and waves.mjs.
   - Package names use their own prefixes so they don't collide with GP, INT, MA or BC: PGR (git and providers), PCO (composer), PTF (terminal and files), PRS (remote and settings), PBS (browser and shell), PAT (automation and threads), PCB (Chrome behaviour) and PCV (Chrome visual). Test packages take -T1, -T2 and so on.

## Guard round 10 installed; MOS owner calls (main session, 2026-12-20, about 22:20)

1. **Guard fix 10 is installed.**
   - The dev suite passes 8399 of 8399 cases (6688 block, 1711 allow).
   - It was copied in with cp -R, and diff -rq reports the two folders identical. The probe token is blocked with rule `probe`.
   - The launcher suite is running on the live copy.
   - Round 10 was the last red-team round. From now on the guard changes only for real incidents or false positives.
2. **The guard's MCP-tool rule (R10-7) is not active yet.** It blocks subagents from tools that delete worktrees, change permission modes or settings, or create scheduled tasks.
   - The rule only fires once the hook matcher in `.claude/settings.json` covers those tool names.
   - Changing that matcher is a security-settings change, so it is the owner's call. The main session asked the owner and has not edited it.
3. **MOS design:**
   - Review 2 failed with 6 blocking items. Most are safety items: the probes must never refresh a token, write a file or call the network, and must never cause a route switch.
   - Revision 3 and review 3 run as wf_551dd21d-1c5, with a fourth round if review 3 fails.
4. **The three owner calls in MOS section 5, decided by the main session:**
   - A signed-in plan shows "Ready to turn on" and does not turn itself on. No auto-on switch is built.
   - Spending limits move to the Orchestration page.
   - The page is named "Orchestration".
   - Reason: all three keep "never switches to a paid route by itself", and each one can be reversed later by a single package.

## Checkpoint install (owner, 2026-12-20, 22:11)

1. **The owner's answer:** "Yes, checkpoint". It approves one extra `pnpm install-local`, run once the current queue lands, before the parity and MOS work. The final install at the very end still happens.
2. **"The current queue"** is the 85 entries in resume-r1.js PKGS: the QA fixes, native Mac, Liquid Glass rail and tabs, model agnostic, Bot computers, general purpose, integrations, tab autocomplete, ⌘B and base green. It does not include the about 132 parity packages or the MOS packages.
3. **Checkpoint conditions:**
   - every queue package has merged, or has been deferred past the checkpoint with a written reason;
   - the last integration run on the final build is green against its base;
   - the owner has seen the LG-RAIL and LG-TABS before-and-after shots.
4. **A package stuck after its review limit** is judged by the main session. It is fixed with a main-session note, or deferred past the checkpoint. It never holds up the checkpoint without a decision.
5. **The guard's hook matcher (R10-7):** the owner answered the checkpoint question but not this one, so the matcher stays as it is.

## Push, handoff notes, INT-1223 (main session, 2026-12-20, 22:25)

1. **Push.** The owner asked at 22:19: "make sure we've pushed all progress that is good so far".
   - The 14 in-progress package branches were pushed fast-forward under their own names, after a secret scan. The only hits were fixture tokens that were already on origin in the same file.
   - No branch, tag or refs/boathouse ref now holds unpushed work, except commits that agents made minutes ago and push at the end of their round.
   - Report: recovery/PUSHED-1220-part4.md.
2. **audit-1219 is only on this Mac.** It is 398 MB; its text files are about 28 MB.
   - A GitHub backup needs the owner's yes, and must exclude design/owner-rail-ref-1220.webp. Asked at about 22:25.
   - Proposed: text files only, as one commit with no parent, pushed to a refs/backup/ ref in natejly/tabs (no new repository, no branch), after a secret scan.
3. **Handoff notes.** The owner, at about 22:20: "also in the claude md for the subagents let's make sure we're handing context off so we'r not wasting".
   - ~/.claude/CLAUDE.md has a new section, "Context handoff (main session and every agent)":
     - briefs carry what is known;
     - agents read their note first and re-check only what changed;
     - they write the note before returning, and return pointers rather than dumps.
   - pkg-common.md has a new "Handoff notes" section: one note per package at audit-1219/handoff/<ID>.md.
     - Spec agents start the note, and fix agents rewrite it every round.
     - Reviewers only read it. They verify its claims and never edit it.
   - resume-r1.js pre() names the note.
     - The DAG runs re-read resume-r1.js for each new package, so every package started from now on gets it.
     - Agents that are already running keep their old prompt.
4. **Guard launcher suite on the live copy:** all passed. Launcher latency: p50 100.2 ms, p95 355.7 ms, max 1571 ms.
5. **INT-1223 runs as wf_17b1b716-6ee.**
   - The batch, in merge order: INT-1, TAB-1, TAB-2, GP-1, GP-3, MA-2, QF-C1, QF-E2 and BG-SV1.
   - Base: build bf76608f6, with its base suites run as well.
   - All 9 merged cleanly in the test tree.
   - An independent verifier checks the report. The PR texts for the 8 packages without a PR are drafted alongside, and those PRs open after the verdict.
6. **Held out of INT-1223:**
   - **KB-1:** it conflicts with build in packages/protocol/src/shortcuts.ts, against BH-3's 76cc46ced. Its merge round runs as wf_a54d03cf-533, from qa/reviews/KB-1-merge.md.
   - **QF-M:** it conflicts with QF-E2 and INT-1 in server http.ts, plugins/contract.test.ts and plugins/devicepanel/*. It gets a merge round once INT-1223 merges.
   - **NM-D1 and QF-I** are in fix rounds. QF-H follows NM-D1.
7. **Scheduler coverage.** The transcript's Workflow arguments were matched against the running runs. All 57 open packages (not merged and not passed) are in a running run, so there are no orphans.

## MOS design after review 4 (main session, 2026-12-20, 22:40)

1. **wf_551dd21d-1c5 is done.** Revision 3 drew review 3: fail, 10 blocking. Revision 4 drew review 4: fail, 4 blocking. The count is falling, and every blocking item is a policy call or a fact fix.
2. **The main session's calls are in design/models-orchestration-settings-calls-5.md.** In short:
   - The Other-agents "Add" becomes a link, and no snapshot holds agent records or env values.
   - "By itself" means boot, timers and the 20 s route refresh. Opening the page and pressing Refresh or Use are owner actions.
   - A route the owner connected or turned on keeps itself working: session upkeep and model list, at most every 10 minutes. A route whose plugin is off spawns nothing.
   - MOS's own Codex and Claude light probes run only when the page opens or on Refresh.
   - The ChatGPT gate covers only `disconnected`, and Refresh calls `publicStatus`.
   - Locale catalogs are soft files. Every package lists the catalogs the i18n test requires.
   - D4 stays. hasModelRoute, Health, Telegram, iMessage and routines must agree with the effective default.
   - ChatGPT never reads "Ready to turn on". This is confirmed as the main session's reading of owner call 1.
   - Nine of review 4's non-blocking items become required.
3. **Next:** revision 5 is checked by two reviewers with different lenses (owner rules and calls; buildability, leases and parity), with a revision 6 if either fails. The MOS packages still go into PKGS only after the design passes, and they run after the checkpoint queue.

## KB-1 merge round passed (main session, 2026-12-20, 22:39)

1. **wf_a54d03cf-533 is done.**
   - Fix round 4 merged origin/build (a5701f1bb, pushed).
   - Review 4 passed at that head, with no blocking items.
2. **Judged by the main session:**
   - The shortcuts.ts resolution keeps both sides. KB-1's "Mod B / Mod \" row now names ⌃⌘S. BH-3's separate "Ctrl Mod S" row keeps no third element, so it is still not a starter shortcut.
   - KB-1's own diff against build is 10 files, all in its spec.
   - merge-tree is clean against build bf76608f6 and against the INT-1223 test tree 4f97144ae.
   - The e2e spec was not re-run, since this round changed text only. The menu click is covered by unit tests. Accepted.
3. **KB-1 joins the next merge batch (INT-1224),** which is built on the build that INT-1223 leaves.
   - QF-M joins it after its merge round. That round starts once INT-1223 merges, because QF-M conflicts with QF-E2 and INT-1.
   - NM-D1, QF-I and any new passes join as they pass.
4. **KB-1's PR body must say:**
   - the wording changed on Settings, the cheat sheet and the guide;
   - View > Hide Sidebar shows ⌘B, but its click replays the effective hide-sidebar chord (⌘\ by default).

## QF-A after its review limit; QF-A2 queued (main session, 2026-12-20, 22:44)

1. **wf_2635d2bf-a6e is done.** Rounds 6 to 9 drew reviews with 2, 3, 4 and then 1 blocking items. The head is 345332096, which is pushed.
2. **The last blocking item is in QF-A's own class, so it is fixed in QF-A, not deferred.**
   - `git clone` with `-c`, `--config` or `--template`, and `git init --template`, run a program or a hook at full autonomy.
   - That is the same class as `git -c` and `git config`, and a working path to running anything.
3. **Ruling: one more round, from qa/reviews/QF-A-main10.md.**
   - The round fixes the clone and init item.
   - It closes the whole git class in one sweep: every option that runs a program, sets config, or points git at hooks, templates, an exec path or a remote helper. The list comes from the installed git's own `-h` output, and goes into the spec as a table that review 10 judges by.
   - It closes `NAME[i]=` in the env-assignment class.
   - Everything else goes to QF-A2.
   - Runs as wf_433cd23f-57a.
4. **QF-A2 is queued.** It was named in PACKAGES-R1.md but never in PKGS, so its classes had no home.
   - It covers: programs with exec or script options (vim -c, tar -I, rsync -e, ssh -o ProxyCommand and others), module runners, judging the program after a wrapper, variable path operands, and env value paths.
   - It is stacked on QF-A. dag-r1 run wf_7b78cff4-d61 starts it when QF-A passes; its waiter allows up to 40 rounds of 9 minutes.
   - It does not hold the checkpoint install.
5. **Rule slip, recorded.** QF-A's fix-6 agent edited two test files and destructive.ts with an in-place sed. That broke RULES.md rule 1 (files only with Write and Edit). The edits were small and were re-read, and nothing destructive ran.
   - This is the second harmless slip of this kind, after QF-K's `printf >>`. It is not an incident, so the guard does not change (round 10 rule).
   - The round-10 note repeats the rule.
6. **Behaviour changes the owner will notice when QF-A merges.**
   - The floors also gate coding agents (claude-code perms and policy, approvals, automode).
   - `FOO=1 make` asks, unless the name is on the harmless list. That list covers CI, NODE_ENV, TZ, LANG, LC_*, DEBUG, PORT, HOST, VERBOSE, LOG_LEVEL and the like.
   - python3 heredoc and pipe forms ask.
   - Writes through `git -c` and `git config` are queued.
   - Report-mode Bots lose `sed w`, `sort -o` and `git branch <name>`.
   - All of these go in the PR body and the final report.

## Resume run wf_3f0f97c7-137 finished; QF-F1 passed (main session, 2026-12-20, 22:55)

1. **The run is done.** It covered QF-C1, QF-F2, QF-G, QF-F1, NM-A2, I18N and QF-E2.
   - QF-F2, QF-G, NM-A2 and I18N were already in build.
   - QF-C1 and QF-E2 are in INT-1223.
2. **QF-F1 passed review 4 at efc799676, which is pushed.**
   - It is clean against build, but it conflicts with the INT-1223 tree in packages/server/src/http.ts.
   - Once INT-1223 merges, QF-F1 gets a merge round: merge origin/build, keep both sides, run the proof tests. Then it joins INT-1224.
3. **Process slips.** All were harmless, and all appear in the run's own reports.
   - QF-C1 fix 5 wrote three files through a python heredoc. It also ran one `pkill` that matched nothing.
   - QF-F2 fix 2 edited approvals.ts through a python heredoc.
   - Both happened on 12-20 between 12:30 and 15:06.
   - A probe of the live guard at 22:50 blocks both forms, under the heredoc and kill-by-name rules.
   - In-place sed is still not blocked. Under the round-10 rule, the guard does not change for harmless slips, and the briefs keep the rule.

## Parity fix plan after revision 1 (main session, 2026-12-20, 22:55)

1. **Design B (wf_d4c8d18b-1bb) is done.**
   - Five reviewers found 39 blocking items in the merged plan: gp-co 11, tf-rs 6, bs-at 6, cb-cv 10, plan 6. None of the already-fixed claims was false.
   - Revision 1 fixed the items, or refused two with evidence.
   - The plan now has 160 packages: 122 fix, 34 test and 4 precursor. They fall in 14 waves at cap 14, with 144 gated.
   - plancov covers 492 of 492 rows and 110 of 110 change items.
2. **Nobody has checked revision 1 yet, so it has not passed.** A verification round, design C, runs next:
   - an applier step for items 4 to 9 below;
   - then the same five lenses check every round-1 item and everything revision 1 added;
   - then one revision 2, if anything still blocks.

   The main session judges after that.
3. **PRC-4 and rules 10 to 15 are accepted.**
   - PRC-4 is a settings-key extension point. It is a generic hook in its own commit and keeps behaviour the same.
   - A test shows that the registry's output is identical before and after.
4. **chrome-behavior-100 (saving HTTP-auth passwords, in PCB-5): build it,** under these conditions.
   - It asks before saving and never saves silently. It offers "Never for this site".
   - Passwords are stored only through Electron safeStorage. They never go in plain text, settings, logs, crash reports, snapshots, exports or sync.
   - If encryption is unavailable, saving is off with a note. There is never a plain-text fallback.
   - It works only in the owner's own browsing.
     - In a tab a Bot or agent is driving, the dialog is not filled.
     - No Bot tool, MCP tool, plugin or route can read, list or submit a saved password.
   - Settings lists the saved sites and deletes them at once.
   - Tests pin each of these.
5. **PRS-5 (local guest links) moves to ownerOptions.** It joins the guest-sharing family (threads-projects-02, -12, -16 and -62): letting other people reach the owner's local server is the owner's call.
6. **remote-devices-15 (per-area read and operate levels for linked devices): build it.**
   - It only narrows access, so it needs no owner call, and "Match T3 fully" asks for it.
   - Server routes enforce the level. Tests show that a read-level device fails every mutating route of its area.
   - PRS-T1 tests it instead of only reporting it.
7. **settings-misc-43 (Diagnostics).** If T3 shows the page without a developer gate, Tabs does too, because "Match T3 fully" overrides the earlier Dev-mode cuts. PRS-T1 then tests that, not the gate.
8. **terminal-files-58 (path completion when browsing for files): the not-applicable call stands.** Go to file and the folder browser cover it. PTF-1's section says so.
9. **composer-chat-30 (T3's attachment caps and the path insert for files over the limit): not applicable,** checked by the main session.
   - Tabs has no count or size limits on purpose (packages/desktop/src/renderer/src/lib/uploads.ts:3 at bf76608f6), so there is no limit to go over.
   - The resize-images toggle in the same row is already fixed (lib/image.ts).
10. **Scheduling.**
    - The plan's packages run after the checkpoint queue, which is the 85 PKGS entries, wave by wave as gates allow.
    - Waves are recomputed against the in-flight list of that time, because verify-1220/inflight-files.json dates from 12-20.
    - Handoff note: P/audit-1219/handoff/parity-plan.md.

## MOS design after review 6 (main session, 2026-12-20, about 23:10)

1. **Reviews 5 and 6 both failed.** Reviews 5a and 5b had 4 and 2 blocking items; reviews 6a and 6b had 3 and 2.
   - Every round finds another background path that the existing code already runs and that the design's hand-made list missed.
   - Listing paths by hand will not converge.
2. **Checked by the main session: build does not spend on a timer.**
   - The timed Claude status (claude-plan/status.ts:57-88) spawns `claude -p`, but it sends only the `get_usage` control request. It sends no user message, so it starts no model turn and spends no tokens.
   - The timed paths on build are status work.
3. **Calls 7 to 10,** in design/models-orchestration-settings-calls-7.md:
   - **One rule for background work.** Status work for plugins that are on runs at T3's provider-check interval (general.provider-check, default 5 minutes). That replaces the 10-minute numbers.
     - Plugins that are off run nothing.
     - No model turn or route switch happens by itself.
     - A host that is not loopback is contacted by itself only for a route the owner turned on.
     - C1 is decided as (b), at that interval.
   - **A fail-closed test owns the class.** MOS-0 runs a whole-boot rig with fail-closed spawn and network trip wires. Its spec agent builds the inventory by mechanical search.
   - **Pin.** The design is pinned to the INT-1223 merged tree 4f97144ae, which includes MA-2.
   - **Order.** Pacing comes before any automatic path.
   - The review-6 non-blocking items are required.
4. **Next.** Revision 7 and reviews 7a and 7b run now, as wf_1f568ac0-337. If either review fails, one more round (8) runs, and then the main session judges.
5. **Parity round 3 (design D)** runs as wf_c994d9db-cb9. See the next section.

## Parity fix plan after revision 2 (main session, 2026-12-20, about 23:10)

1. **Design C (wf_324c039f-e53) is done.**
   - **The applier applied items 4 to 9:**
     - PCB-11 was split out for HTTP-auth passwords;
     - PRS-5 went to ownerOptions;
     - PRS-24 builds the per-area levels;
     - Diagnostics shows without Dev mode, in PRS-20;
     - the notes for terminal-files-58 and composer-chat-30 were written.
   - **Round 2 found 18 new blocking items, and 7 round-1 items were still open.** Revision 2 fixed all 25 and refused none.
   - **The plan now has 161 packages:** 123 fix, 34 test and 4 precursor. They fall in 14 waves, with 147 gated. plancov covers 492 of 492 rows and 110 of 110 change items.
2. **The precursors changed the most.**
   - import.meta.glob is gone, because only Vite has it. In its place:
     - a pure compose() with explicit lists;
     - one-line soft barrels with staleness tests;
     - a test of the real index under tsx;
     - defined contribution contracts: ComposerPart, WebTabPart and WebPart.
   - More than 23 packages build on them, so round 3 reviews them in full.
3. **Round 3 (design D) judges by class.**
   - **From now on, findings about file lists and test details do not block.** Each package's spec agent re-derives its files and tests at its start commit, and the package's own reviews check them.
   - **New hard files.** When a spec adds a hard file that plan.json did not list, the main session re-runs waves.mjs before the package's fix round. It holds the package if another unmerged package holds that file.
   - **What still blocks in round 3:**
     - a round-2 item that is not fixed;
     - a false already-fixed or not-applicable call;
     - a dropped row or behaviour;
     - a duplicate;
     - a break of an owner rule;
     - a flaw in a precursor or its contract;
     - a wait that would put two packages on one hard file in the same wave.
4. **PAT-1: "catch up if missed" stays on by default, matching T3.**
   - A routine is the owner's own instruction to run a model turn at a time, so rule F7 (nothing calls a model by itself) does not apply to it.
   - It fires once and never more. The run row shows "Ran late", with the time it was due.
   - The PAT-1 brief says that triggers.test.ts:51 and triggers-edge.test.ts:389 change on purpose.
5. **Slips, all harmless.**
   - The design-C applier deleted, with one shell `rm`, a placeholder file it had made by mistake inside fix-design.
   - Reviser 2 ran one extra read-only `node -e` JSON.parse.
   - The guard blocked one heredoc call from reviser 2, correctly.

## Parity fix plan accepted after revision 3 (main session, 2026-12-20, about 23:30)

1. **Round 3 (wf_c994d9db-cb9).**
   - The applier applied the PAT-1 call and the cheap items left from revision 2.
   - tf-rs and cb-cv passed. gp-co, bs-at and plan found 6 blocking items, all in the four precursors and their contracts:
     - per-part state cannot reach a part's own banners, gates and keys;
     - there are no field-prop or paste, drop and dragover slots, and no Draft type;
     - WebTabCtx was undefined, and WebPartCtx lacked popup, profile and app scope;
     - the real-index tests cannot load CSS and electron under tsx;
     - PRC-4's baseline test forbids the default flips that PCO-2 and PBS-11 make on purpose.
   - Revision 3 fixed all six and refused none:
     - the hooks return part state, passed back as ctx.self and ctx.parts[id];
     - fieldProps and the paste, drop and dragover slots are in, first true wins;
     - Draft is defined;
     - leaf types.ts, compose.ts and host.ts import no part;
     - a source-reading index check replaces the real-index test;
     - PRC-4's fixture has an `intended` map.
   - **Counts:** 161 packages in 14 waves, 147 gated. plancov covers 492 of 492 rows and 110 of 110 change items.
2. **Accepted without a fourth plan round.** What is left is how the contracts fit the code. The precursor packages settle that in their own spec, fix and review rounds, and every dependent package waits for its precursor to merge. So dependents read the real contract at their start commit, not the plan's sketch.
3. **The precursor reviews must check round 3's items explicitly:**
   - part state through the hook's return value, ctx.self and ctx.parts;
   - the fieldProps and event slots;
   - Draft, and the setters and refs in PartCtx;
   - WebTabCtx;
   - WebPartCtx's popup, profile and priv, its two-phase scope and installOnce;
   - leaf modules that import no part;
   - the source-reading index check;
   - PRC-4's intended map.

   Each precursor ships a fake-part test for every slot its dependents use.
4. **The class rule holds for every package review in the plan,** as item 3 of "Parity fix plan after revision 2" says. A spec that adds a hard file plan.json did not list makes the main session re-run waves.mjs before that package's fix round.
5. **Scheduling.**
   - Wave by wave, with gates recomputed against the in-flight list of that time. Precursors run as soon as their files are free.
   - New parity packages start only when the machine has room: heavy.sh's free-memory gate, and the 8-agent cap per workflow. Until then the checkpoint queue (86 PKGS entries) goes first.
   - Briefs and rules are in the PACKAGES-R1.md section "Parity fix plan: 161 packages".

## LG-TABS after its review limit (main session, 2026-12-20, about 23:50)

1. **The run.** wf_6a5697f8-53c (task wzfeytfxe) ran LG-RAIL and LG-TABS for about 10 hours.
   - Its LG-RAIL result (review 2 pass at a6fb9a5c5) is out of date. After it, the main session's look at the shots (LG-RAIL-main.md) and review 3 (changes, at ed40ac504) followed.
   - LG-RAIL fix 4 is running in wf_804a9939-4d0. Its latest local commit is 7d5d06444, one ahead of origin/feat/lg-rail. Nothing changes there.
2. **LG-TABS: four reviews, with 4, 4, 5 and 2 blocking items, at 4d302b16a.**
   - Review 4 found no defect. Typecheck, unit tests (proven to fail without the fix), e2e on the merged tree (12 of 12) and the focus ring all hold.
   - Its two blocking items are missing evidence: no shots for the other strips and states, and no shots on the merged tree.
   - The main session opened the after shots (browser, glass-light and glass-dark). The pill reads as glass, nothing clips, and Chrome's layout is kept.
3. **Ruling: one more round, from native-mac/reviews/LG-TABS-main5.md.**
   - Shoot every strip and state the harness can reach (terminal, Bot editor, sheet and Office tabs, groups, loading and audio tabs, a banner). Use glass-light and glass-dark, Reduce Transparency, Increase Contrast, and solid light and dark.
   - A surface the harness cannot reach gets a computed-style check in the running app, with the reason written down.
   - Re-shoot on the merged tree, and add a keyboard-focus shot.
   - Replace the liquidTabsOff hash guard with a guard that holds by construction: every liquid-tabs.css selector is scoped under the glass-on root, and the stylesheet is imported once. The hash guard would fail every later package that edits a tab rule in toprail.css, browserstrip.css, primitives.css or styles.css on purpose, and the parity plan has many such packages.
   - Started as wf_45a34d90-51f (task wx5jor698), with up to 4 more reviews.
4. **The round-2 owner calls, decided here:**
   - fix-browser-theme-active-tab.spec.ts: the glass-on branch accepts the translucent pill, because glass on the tab strips is the default. The glass-off branch keeps the 12-19 assertions.
   - CSS-only coverage: not accepted for surfaces the harness can reach.
   - The hash guard: replaced, by item 3.
   - The round-1 heredoc slip: recorded. Its content was reviewed and committed. The guard now blocks heredocs.
5. **Before merge,** the main session sends the owner the before and after pairs for LG-TABS and LG-RAIL with SendUserFile. LG-RAIL still merges only after GP-5 (LGR-7).

## QF-A passed review 11 (main session, 2026-12-21, about 00:15)

1. **The run.** wf_433cd23f-57a (task wa3xsda75), from QF-A-main10.md.
   - Review 10 (at 258781cf3) found one blocking item: `git merge-index <program>` was missing from the git class table.
   - Fix 11 added it, and gave written verdicts for nine newer git commands.
   - Review 11 passed at 398b27ed1. It probed 31 spellings: all are hits except the dashed `git-merge-index` binary.
   - Evidence: the QF-A tests pass 38 of 38 and fail without the fix; the server typecheck passes; test:scoped is 419 of 420.
   - The one failure, "a Bot whose computer lives on a linked computer" in remote.integration, fails on build too. Nobody owns it yet, and it goes in the final report.
2. **The main session checked:**
   - origin/fix/qa-qf-a is at 398b27ed1, 0 behind origin/build bf76608f6.
   - merge-tree is clean against build, and against the INT-1223 tree 4f97144ae.
   - prs/QF-A.md lists the owner-visible changes (its "What the owner will notice" lines):
     - `FOO=1 make` asks unless the name is on the harmless list;
     - python3 heredoc and pipe forms ask;
     - writes through `git -c` and `git config` queue;
     - report-mode Bots lose `sed w`, `sort -o` and `git branch <name>`;
     - new approval cards for `git rm -r/-f`, `docker rmi` and podman;
     - `git merge-index` always asks.
3. **Accepted.** The minors from reviews 10 and 11 are new classes, not spellings of QF-A's own classes. They went into the QF-A2 section of PACKAGES-R1.md as items 7 to 12 at 00:15. Item 7 goes first, because today the Bot runs those commands at full autonomy:
   - variables set by a builtin and then used as a program (`printf -v`, `read`, `let`, `: ${X:=}`, then `export`);
   - substitution values at the floors;
   - dashed git binaries;
   - `*_HOST` values;
   - file-writing options at the floors;
   - `push --prune` and the smaller items.
4. **QF-A2 started by itself.** Its DAG run (wf_7b78cff4-d61, task ww39wpjrw) saw the pass, and QF-A2:spec began at about 00:11 from origin/fix/qa-qf-a. Workflow agents cannot be messaged, so the spec agent may have read the section before items 7 to 12 were added. QF-A2's reviews read the section, so a spec that misses them gets sent back.
5. **Merge.** QF-A joins INT-1224, after INT-1223 lands. The batch also has KB-1 a5701f1bb, QF-F1 and QF-M (each after its merge round), NM-D1, QF-I and any new passes.
6. **Checkpoint install.** The owner has not answered the question about installing after INT-1223. The approved plan stands: one checkpoint `pnpm install-local` once the whole queue has landed (QF-A2 does not hold it), and the final install at the end.

## QF-I and NM-D1 passed; QF-I gets round 5; BG-TS added; INT-1224 fit (main session, 2026-12-21, about 00:19)

1. **The run.** wf_fabb07b2-c0d (task wc3rpav70).
   - QF-I review 4 passed at 67e4b05d6. Round 4 fixed daysFor('month') in ja, ko and zh-Hans.
   - NM-D1 review 4 passed at 38254549e. Round 4 fixed the windowBg test mocks that INT-1222 found.
   - Both branches equal origin.
2. **QF-I goes back for one round, from qa/reviews/QF-I-main5.md.** Reviews 1 to 4 carried two correctness items as minor. The main session judged both worth fixing before merge:
   - **A lost pause.**
     - usage.ts:231 `pause()` writes `${today}|daily` over a plain pause on the same key.
     - `isPaused()` then deletes the key when the daily cap is lifted, so a pause from another cap is lost for the rest of the day, and the Bot can spend past that cap.
     - The `daily` pause is new in this package.
   - **A dropped memory line.** The memory import skips a clean line that has an untrusted twin. That breaks the spec's rule 02 and loses the clean copy.
   - **The PR body must name:**
     - the payer label renames;
     - that `perProvider.openai` now covers Codex API-key spend;
     - how `openai:codex` counts against caps;
     - that the month window around DST is the old behaviour.
   - The DST item is the old behaviour and stays as it is.
   - Started as wf_75e20df3-3b5 (task w13k7fnwo), with up to 4 reviews.
3. **NM-D1 is accepted.**
   - Its PR body still lacks the stored `warnBeforeQuit: true` behaviour, the en.json "Ink" catalogue sync, the missing es.json translation, and the device-untested items (title-bar double click, full-screen close, Dock reopen, traffic-light placement). Its merge round adds them.
   - Its review found that test:scoped runs desktop tests without `--experimental-test-module-mocks`, so branches that touch the two `mock.module` tests show a false failure.
   - That became **BG-TS** (PACKAGES-R1.md section), an independent package. It is in the same run as QF-I.
4. **How INT-1224 fits** (batchfit.mjs against the INT-1223 tree 4f97144ae; output in scratchpad batchfit-1224.txt).
   - **Clean:** KB-1 a5701f1bb, QF-A 398b27ed1 and QF-I 67e4b05d6.
   - **Conflicts:**
     - QF-F1, in http.ts;
     - QF-M, in http.ts, contract.test.ts, devicepanel backends, index and routes, and scope.ts;
     - NM-D1, in main/ipc.ts and pageDialogs.ts;
     - QF-F1 and QF-M with each other, in http.ts.
   - QF-H conflicts with everything in ipc.ts, because it is older. It already waits for NM-D1.
   - **So, once INT-1223 lands in build:**
     - QF-F1 and NM-D1 each run a merge round (merge origin/build; never rebase).
     - QF-M's merge round also merges QF-F1's merge-round head (stacked), or QF-M moves to INT-1225. The main session decides when INT-1223 lands, by whether QF-F1's merge round is done.
     - INT-1224 is KB-1, QF-A, QF-I (after round 5), QF-F1, NM-D1, QF-M if stacked, and any new passes.
     - QF-H runs its merge round after NM-D1 merges, and joins INT-1225.
   - INT-1224's base run also settles the desktop codeTimeline.test.ts "an orchestrating session" failure that QF-I saw, which is not on the INT-1222 base list.

## MOS design after revision 8 (main session, 2026-12-21, about 00:21)

1. **The run.** wf_1f568ac0-337 (task w6kr6n9nc).
   - Revision 7 failed: review 7a had 4 blocking items, review 7b had 6.
   - Revision 8 failed: review 8a had 2, review 8b had 3.
   - Both round-8 reviews confirm that the earlier blocking items stay fixed, that calls 7 to 10 are in the body, that the engine-to-plugin map is right, that call 9's order holds, and that the T3 parity table is complete.
2. **What was left:**
   - one decision for the main session: the 30 s confirm probe;
   - one gap in the rig: it never reaches the hourly, 6-hourly or daily timers;
   - three existing tests or route tables that packages must edit: MOS-4's nav and personas tests, MOS-0a's status.test.ts case 13, and MOS-1c's routeclass.test.ts.
3. **Calls 11 to 14,** in design/models-orchestration-settings-calls-11.md:
   - **Call 11:** the confirm probe goes. A page open probes once. An owner action may re-probe only when its own work ends, triggered by an event, never by a timer. The install re-look runs when the install exits.
   - **Call 12:** a 25-hour long-horizon phase in the rig, a pattern for re-arming `setTimeout` chains, and `mustFire: false` needs a period plus a unit test.
   - **Call 13:** the test and route edits are named. Orchestration is a desktop-only page. The class rule from the parity plan holds: a test the design did not name is a spec-round finding.
   - **Call 14:** every non-blocking item is applied. Two reading questions are decided:
     - the CLI-update manifest fetch stays, skipping CLIs whose plugin is off;
     - the idle SDK probe may start the owner's MCP servers only while claude-code is on, at most once per interval.

     Both go in the final report.
4. **No ninth review round.**
   - An applier writes revision 9, and one verifier checks only that each call landed with no contradiction left in the body. There is one fix pass if needed.
   - This is wf_d7580cda-f5e (task wm6yafyra).
   - After it passes, the design is accepted. The MOS packages join PKGS after the checkpoint queue, MOS-0 (the quiet-background rig) first, and each package review checks the calls by class.

## INT-1223 judged: five landed; INT-1224 started; MOS design accepted (main session, 2026-12-21, about 00:42)

1. **INT-1223.** Run wf_17b1b716-6ee; report recovery/INT-1223.md; merged tree 4f97144ae. The verifier agrees, with two minor gaps.
   - **Landed.** Each PR is a merge commit pinned to its tested head (scratchpad land.mjs): INT-1 #1798, TAB-1 #1799, GP-1 #1800, GP-3 #1801 and BG-SV1 #1803. Build is now 2b054bbe1.
   - **QF-E2 #1802 closed without merging.**
     - Its three commits had already landed through INT-1.
     - Merging the branch gives build's own tree (bf8f4ae2c).
     - GitHub reported a conflict only because the branch has more than one merge base with build.
   - **Two "WIP snapshot" commits stay in history:** d20337f89 (QF-E2, inside INT-1) and 8804189e7 (BG-SV1).
     - Both are part of heads that passed review.
     - Together they are 12 files of code and docs.
     - Their file lists show no secrets.
   - **MA-2:** guard G-17 failed. It gets fix round 4 (qa/reviews/MA-2-int1223.md: use ui/Select).
   - **QF-C1:** guards G-05 and G-16 failed. It gets fix round 9 (qa/reviews/QF-C1-int1223.md: a type token and Tip).
     - This round starts after INT-1224 lands. QF-C1 conflicts with NM-D1 in main/ipc.ts and main/pageDialogs.ts, so one round can then do both the fix and the merge.
   - **TAB-2: no change.**
     - Its G-23 and i18n failures come from four old QF-I commits.
     - QF-I's newer head, 67e4b05d6 (rounds 3 and 4), has neither failure.
     - TAB-2 lands in the same integration test as QF-I, merged after it.
2. **Queue check against 2b054bbe1.** I ran waitpass over all 87 PKGS ids, then the scratchpad scripts stackcheck.mjs and batchfit.mjs.
   - **Passed but not landed:** BG-DL, BG-E2E, BG-SV2, INT-2, KB-1, MA-2, NM-D1, QF-A, QF-C1, QF-F1, QF-M, TAB-2 and TAB-2b. QF-E2's content is already in build.
   - **Clean against build and against each other:** BG-E2E, BG-DL, INT-2, KB-1, QF-A and NM-D1. These six are the INT-1224 batch.
   - **Conflicts:**
     - QF-F1, in http.ts, where build moved the owner-only keys into OWNER_SETTINGS_KEYS;
     - QF-M, in six files, and with QF-F1 in http.ts;
     - QF-H, in ipc.ts, with build and with nine packages;
     - BG-SV2, in plugins/contract.test.ts, with build and with INT-2.
   - **Stacks:** TAB-2b carries QF-I, MA-2 and TAB-2 commits. NM-S1 is stacked on NM-D1, and INT-3a on INT-2.
3. **Started:**
   - INT-1224: wf_7091b407-802 (task wm64dzif6). Brief recovery/briefs/int-1224.md. It has a verifier, and the PR text step must include NM-D1's required items.
   - MA-2 fix round 4 and QF-F1 merge round 5: wf_3ce72ebc-dc5 (task wgc3oeyxx). QF-F1's note is qa/reviews/QF-F1-merge.md.
4. **Order: one merge round per package.** heavy.sh is saturated, so extra parallel rounds would only queue.
   - After INT-1224 lands: QF-C1 round 9, and BG-SV2's merge round.
   - After QF-I passes round 5: QF-I, then TAB-2, in the next integration test, with MA-2 and QF-F1 if they have passed. TAB-2b follows QF-I, MA-2 and TAB-2.
   - After QF-F1 lands: QF-M's merge round.
   - QF-H gets one merge round, after the packages that change ipc.ts have landed.
5. **MOS design accepted at revision 9.**
   - verify-9 passed: design/models-orchestration-settings-verify-9.md, run wf_d7580cda-f5e.
   - The applier corrected three call details instead of copying them (design section 13), and I accept those corrections:
     - status.test.ts case 13 sits at lines 71 to 84;
     - routeclass.test.ts classifies only mutating routes, so the read route's class is proved in MOS-1c's route.test.ts;
     - the package waits are re-checked when each package is scheduled.
   - **The MOS packages stay out of PKGS for now.** The checkpoint install is approved for when the PKGS entries land, so adding them now would delay it.
     - They join after the checkpoint install, MOS-0 first.
     - They follow the design's section 4.1 (file leases) and each package's waits, re-checked against build when the package starts.
     - The design's line references are at 4f97144ae. Spec rounds re-derive them at their own start commit (class rule).

## QF-I and BG-TS passed; the next merge batch is lined up (main session, 2026-12-21, about 00:52)

**A note on times.** Section times from 12-20 at about 23:50 through the previous section ran ahead of the clock, by 8 to 70 minutes. I compared them with the files' modified times and corrected the 12-21 headers to the clock, which is PST from the system `date`. Earlier headers are approximate.

1. **QF-I passed review 5 at e912bd2f8.** Run wf_75e20df3-3b5; review qa/reviews/QF-I-5.md.
   - All three main-session items from round 5 are closed, and each has a test that fails on 67e4b05d6 (13 pass, 2 fail with the old code):
     - a daily pause no longer drops a plain pause, in both orders, for a Bot and for the global key;
     - the import dedupe key now separates clean and untrusted lines;
     - prs/QF-I.md "Round 5" names the label renames, Codex API-key spend in `perProvider.openai`, the `openai:codex` fallback price, and DST as the old behaviour.
   - Noise in the scoped run is the known set: slots.test.ts 386, 387 and 394 (the old 385, 386 and 393, shifted by one line), and claude.stream-failure B12 50 and 51.
   - Open by design, and named in the PR body: the month window around a DST change, and `openai:codex` counting at the fallback price against caps.
2. **BG-TS passed review 1 at d38100938.** Review qa/reviews/BG-TS-1.md.
   - test:scoped now runs each package's tests with that package's own flags, so desktop gets `--experimental-test-module-mocks`.
   - The new test fails on the old script.
   - The PR body draft names the `--print-flags` option and the `flags:` line, as the review asked.
3. **Fit.** Against 2b054bbe1, QF-I, TAB-2 and BG-TS merge cleanly with build and with all six INT-1224 heads (scratchpad batchfit-1225.txt: 36 pairs, no conflict). Neither QF-I nor BG-TS has merged 2b054bbe1 yet; the integration test does that merge.
4. **INT-1225 starts when INT-1224 lands, not now.**
   - Running both at once would double the heavy suite load on a saturated heavy.sh queue.
   - It would also leave the two batches untested together.
   - Batch: QF-I (#1793), then TAB-2 after it, then BG-TS. Add MA-2 and QF-F1 if their rounds pass by then, and anything else that has passed and fits.

## MA-2 and QF-F1 passed; QF-F1's leftover failures are being checked (main session, 2026-12-21, about 01:45)

1. **MA-2 passed review 4 at fa9bf5343.** Run wf_3ce72ebc-dc5; review qa/reviews/MA-2-4.md.
   - The Preset row uses the ui Select, with the same options, value and behaviour.
   - G-17 fails with the old SettingsAdvanced.tsx (26 pass, 1 fail) and passes now (27 pass).
   - No guard limit changed.
   - The branch already merges 2b054bbe1.
2. **QF-F1 passed review 5 at 69fe66b41,** its merge round.
   - Build's `OWNER_SETTINGS_KEYS` line stands in http.ts, and the two new keys joined the shared list in ownerKeys.ts.
   - qff1 "sec-5-08" and scopeowner.test.ts prove it: they give 15 pass, 2 fail without the change and 17 pass with it.
3. **QF-F1's leftover failures.** QF-F1's fix agent saw failures in files it does not change:
   - contract.test.ts (e) and v3.test.ts: also on INT-1223's base list, so these are build failures.
   - desktop design-token and ratchet tests: also on INT-1223's base list.
   - bridge.reconcile: a load flake.
   - browsermcp.test.ts, 2 tests about continue_on_machine: these were never explained, and the review's scoped run did not include the file. INT-1224's full server suites show no browsermcp failure on build 2b054bbe1 or on its merged tree.

   QF-F1 changes relay code (relayedAsPhone), so a real regression is possible. I am checking it before QF-F1 joins a batch:
   - wf_0e45ceee-ae8 (task w3203lnk8) runs the four files alone, three times, on 69fe66b41, compares them with the INT-1224 build log, and attributes any difference;
   - an independent agent re-checks any failure blamed on QF-F1;
   - the note goes to qa/reviews/QF-F1-leftover.md.
4. **Fit.** All twelve heads merge cleanly with 2b054bbe1 and with each other, 66 pairs (scratchpad batchfit-1225b.txt): the six INT-1224 heads, plus QF-I, TAB-2, BG-TS, MA-2, QF-F1 and TAB-2b.
5. **The INT-1225 batch, starting when INT-1224 lands,** in merge order:
   - QF-I, then TAB-2;
   - MA-2, then TAB-2b, which carries the QF-I, MA-2 and TAB-2 commits;
   - BG-TS;
   - QF-F1, if its leftover check clears it.

## QF-F1 cleared; NM-S1 judged after four reviews (main session, 2026-12-21, about 01:50)

1. **None of QF-F1's leftover failures come from QF-F1.** Run wf_0e45ceee-ae8; note qa/reviews/QF-F1-leftover.md. No re-check ran, because nothing was blamed on QF-F1.
   - **browsermcp.test.ts:** the same 2 tests fail on build 2b054bbe1. They are `not ok 2091` and `2092` in /private/tmp/claude-501/i24-b-server.log, and I checked both lines myself. They fail because the tool list has an extra `continue_on_machine`.
     - So item 3 of the section above was wrong to say build has no browsermcp failure. The INT-1225 brief must list these two tests as build failures.
   - **v3.test.ts and contract.test.ts (e):** they fail the same way on build. The contract violations are identical: 605 lines, with an empty diff.
   - **bridge.reconcile:** it passed alone 3 times out of 3, so it was a load flake.
   - **Result:** QF-F1 joins INT-1225, last in the merge order.
2. **NM-S1 used its four reviews.** Run wf_23986568-5f5 at head 4c6386419; reviews 1 to 4 had 7, 5, 3 and 3 blocking items. My decisions and the round-5 brief are in native-mac/reviews/NM-S1-main5.md.
   - **G-06 outline allowlist:** accepted, in three groups (`:focus` replacement rules, fields inside bordered containers, programmatic-focus containers). NM-F1 adds `:focus-within` rings to those containers, then takes the fields off the allowlist. NATIVE-MAC.md NM-F1 says so.
   - **NM-S1b, status colours:** its own package, run after NM-K, not before NM-S2 as Round 2 had it. A token package before NM-S2 would hold up the 17 packages after it.
     - NATIVE-MAC.md has its section now. PKGS and PACKAGES-R1.md list it.
   - **Clipping at 760x480 that the before shots also show:** each problem goes to a later package, which NATIVE-MAC.md now names:
     - sidebar rows: NM-G1;
     - panel overlap: NM-G2;
     - coding header: NM-J1;
     - approval card: NM-H3, with NM-H1;
     - peek card: NM-E.
   - **What I checked myself:**
     - The coding-session header is already broken in `shots/before/coding-session__glass-dark.png`, at 1600 px: the title is cut to "-", and the chevron sits alone under "Open in VS Code". NM-S1's round-4 fix makes the title readable, but at 760 px the header wraps to three rows. NM-J1 owns that layout.
     - The approval card is cut in the same way in `before-min/chat-main__glass-light.png`.
   - **Round 5's blocking items:**
     - force the pressure notice in the capture harness, with no switch in product code, and prove it fits using element boxes;
     - make contact sheets of every after shot, and open them all;
     - in the PR body, list the open items with their owners, plus the dim-to-label mapping and both allowlists.
   - **Running:** wb1dgpctd (run wf_2928a7b2-baf). Its PKGS entry: start fix, round 5, review 5, lastReview NM-S1-main5.md.

## GP-2 judged after four reviews; GP-5 and NM-S1 both change the coding header (main session, 2026-12-21, about 01:57)

1. **Run wf_6d12268d-c3b (task wptxwro12) finished** after about 7.2 hours.
   - QF-E2 passed review 2 at 2f09cf38d, and INT-1 passed. Both had already landed through INT-1223 (QF-E2's content came in with INT-1), so nothing is left to do for them.
   - GP-2 used its four reviews (6, 1, 1 and 1 blocking items), ending at head 619da213e.
2. **GP-2 decisions** (qa/reviews/GP-2-main5.md):
   - **The open item:** review 4 found nothing broken. The only open item is that the e2e spec and the screenshots were not run again after the merge with build.
     - Round 5 runs the spec at 900x600 and 1600x1000 and retakes the four shots.
     - It adds Increase Contrast, Reduce Transparency and light-mode shots.
     - Review 5 runs the spec itself.
   - **Finding 7 is by design.** The line "Not connected: Claude Code (claude-code)" is the general list of suggestable plugins a Bot does not have. GP-3 landed without changing it, and added its own repo hint. Optin test 7 pins it, and the PR body says so.
   - **The clipped settings-search placeholder** goes to NM-I1.
   - **Fit:** GP-2 merges cleanly with build 2b054bbe1, with the INT-1224 merged tree (1dfe86288), with every INT-1225 head, and with GP-5. If it passes in time, it joins INT-1225.
   - **Running:** wnd57b4k1 (run wf_1ad51969-36e).
3. **GP-5 and NM-S1 both change the coding-session header in tab.css.**
   - GP-5 (831baade6) lets the header's first row wrap and keeps the action group in one piece. NM-S1's round 4 (4c6386419) adds its own header block at the end of the file.
   - As text the two merge cleanly (merge-tree), but both sets of rules act on the same layout.
   - Whichever lands second must show coding-session shots at 900x600 and 760x480 on the merged tree, and must drop any rules the other already covers. NM-J1 still owns the header's final layout.
   - A correction: the DAG wf_60181f9e-d41 runs GP-5, INT-2 and INT-3a. Earlier notes said GP-2.

## INT-1224 judged: four landed, two in fix rounds; INT-1225 started (main session, 2026-12-21, about 02:45)

1. **INT-1224's result** (recovery/INT-1224.md). The independent verifier agrees with every verdict.
   - **Safe:** BG-E2E, BG-DL, KB-1 and NM-D1.
   - **Regressions:** INT-2 and QF-A, one test each. Both were attributed with a prefix tree.
   - **Other numbers:**
     - typecheck: 0 errors on both trees;
     - desktop: no merged-only failure, and the batch fixes 12 base failures;
     - server: 65 failures on the merged tree, against 62 on base.
   - **delegate.test.ts is flaky on both trees.** The verifier pooled the runs: 2 failures in 9 merged runs, against 2 in 8 base runs.
2. **Flagged commits accepted:** BG-E2E's single "wip" commit 168ad6189, and BG-DL's WIP snapshot 17695d66b.
   - I read both. Every change belongs to its package:
     - the i18n catalogs and their test;
     - desktop test fixes;
     - crewmate-engine.js regenerated to match its source, which crewmateWeb.test.ts checks.
   - A scan for secrets found nothing.
   - The messages stay, because rebasing and force-pushing are not allowed. The PR descriptions say what each change does.
3. **Landed with merge commits pinned to the tested heads (land.mjs):**
   - BG-E2E #1804, merge 58a882cec;
   - BG-DL #1805, merge 58beaebf4;
   - KB-1 #1806, merge a55fa4e1c;
   - NM-D1 #1785, merge bbd7b0f67, with its title and description refreshed first.
   - build is now bbd7b0f67.
   - **Check:** the diff between build and INT-1224's merged tree touches 46 files, exactly the files INT-2 and QF-A change. So build is the tested tree without those two packages.
4. **INT-2, fix round 3** (qa/reviews/INT-2-int1224.md):
   - The problem: the new route `PUT /api/apps/mcp/servers/:id/trust` is missing from routeclass's CLASS table.
   - The fix: add it as 'owner'. Its handler calls `denyNonOwner` first, and I read that myself.
   - INT-3a is stacked on INT-2, so it merges INT-2's new head later.
5. **QF-A, fix round 12** (qa/reviews/QF-A-int1224.md):
   - QF-A's fail-closed rule from sec-6-06 stays: an image without box-provision runs only on the plain node image.
   - exec-argv.test.ts's non-isolated case was written before that rule, so the test changes:
     - the plain case moves to the node image;
     - a new test proves that any other image is refused.
   - QF-A2 is stacked on QF-A, so it merges QF-A's new head later.
6. **Started:**
   - INT-2 and QF-A: w9edqq6t8 (wf_581a9f7f-384).
   - QF-C1 round 9 and BG-SV2's merge round: wt1pyqxsa (wf_734e7684-91d).
     - QF-C1's note was written for a build that already holds NM-D1, which it now does.
     - BG-SV2's note: qa/reviews/BG-SV2-merge.md, for the contract.test.ts conflict with build.
7. **INT-1225 started:** wjc02zdnr (wf_ac8b86e3-64e). Brief recovery/briefs/int-1225.md; script recovery/workflows/int-1225.js.
   - **The batch on build bbd7b0f67, in order:** QF-I #1793 e912bd2f8, TAB-2 e39d0daf6, MA-2 fa9bf5343, TAB-2b ad9597c9d, BG-TS d38100938 and QF-F1 69fe66b41.
   - **Checks before the start:**
     - batchfit: every head is clean against build, and all 15 pairs are clean;
     - landcheck: every head is the tested head, and none carries commits from the held packages;
     - stackcheck: the only stacks are the known ones (TAB-2 and TAB-2b).
   - **New in this INT:** the batch's Playwright specs run on the merged tree, which INT-1224 skipped. TMPDIR must be a real path.
   - **PR text:** BG-TS's description is to say whether it closes the test:scoped gap NM-D1's PR noted (the missing `--experimental-test-module-mocks`). Its head adds per-package flags.

## LG-TABS passed; before/after pairs sent to the owner (main session, 2026-12-21, about 03:13)

1. **LG-TABS passed review 5 at 09e706da2** (wf_45a34d90-51f; native-mac/reviews/LG-TABS-5.md).
   - Every rule in liquid-tabs.css is scoped to html.glass, and a parser test checks this.
   - The selected tab of one of your own tab groups is a raised pill too. With the old CSS that test fails: 11 pass, 1 fail.
   - The other checks:
     - shots of every strip and state, in glass, Reduce Transparency, Increase Contrast and solid, light and dark;
     - a 760x480 set;
     - unit tests 12 of 12;
     - typecheck 0;
     - scoped: only the four design-token failures that build also has.
2. **The owner's pairs.** I opened the shots myself, then sent six of them with SendUserFile:
   - the solid strip and the glass strip in light and dark;
   - the full browser window before and after;
   - a tab group.

   This was the "send the pairs before merge" step. It does not wait for an answer.
3. **The group colour ring stays on the selected glass pill.** The owner asked for Chrome's tab behaviour to be kept (DECISIONS "Rail and tabs", item 4), and the ring is Chrome's group marker. The caption told the owner.
4. **Fit:** LG-TABS merges cleanly with build bbd7b0f67 and with all six INT-1225 heads (21 pairs). It joins INT-1226.
   - The branch is 24 commits behind build. The INT merge covers that.
   - The feat-tabstrip-chrome e2e spec fails ("chips moved") with or without the glass CSS. INT-1226 must check that it fails on build too, and not count it against LG-TABS if it does.

## NM-S1 passed and joins INT-1226; the native-Mac chain started NM-S2 (main session, 2026-12-21, about 03:18)

1. **NM-S1 passed review 5 at eda13ce37** (wf_2928a7b2-baf; native-mac/reviews/NM-S1-5.md).
   - The main5 note's three blocking items are closed:
     - the pressure notice forced at 760x480: 10 shots, with boxes showing it inside the sidebar;
     - 29 contact sheets, all opened by the reviewer;
     - the PR text.
   - **The forced shots found a real bug, now fixed:** on the solid theme's 76 px rail, the notice's full text ran over the chat.
     - Below 140 px it is now a warning pill.
     - A layout test fails on the old CSS: 3 pass, 1 fail.
     - I opened the solid-light chat-main shot myself, and the pill sits inside the rail.
2. **I checked the PR text (prs/NM-S1.md) myself.** All the asked-for parts are there:
   - the open items owned by later packages;
   - the dim-to-label mapping;
   - the G-05 exceptions;
   - the three G-06 groups;
   - NM-S1b.

   Two more points:
   - **G-05:** no font size uses calc() or clamp() at eda13ce37 (git grep found 0). So the fixer is right that none needs listing.
   - **Added an owner-facing line,** as review 5 asked: on the solid rail the notice is a pill. Its title and the list of the heaviest sessions show only in Details.
3. **Fit.** NM-S1 merges cleanly with build bbd7b0f67, LG-TABS, GP-2 and the six INT-1225 heads.
   - batchfit reports one conflict for it: with QF-C1, in ipc.ts and pageDialogs.ts. Those are QF-C1's own conflicts with build, which its merge round 9 is fixing.
   - **NM-S1 joins INT-1226 with LG-TABS.**
   - **INT-1226 must run `node scripts/nm-s1-sweep.mjs --check` on the merged tree** (PACKAGES-R1, "Make the sweep reproducible"). NM-S1's guards keep G-04 to G-10 at zero, so CSS from another package with values the sweep changes would fail them.
     - If the check reports files, NM-S1 lands first.
     - The other package then merges build and re-runs the sweep in a merge round. Nobody edits the values by hand.
   - The coding header rule from 01:57 still applies: whichever of GP-5 and NM-S1 lands second shows coding-session shots of the merged result.
4. **NM-S2 is running.** The native-Mac chain DAG wf_130283b4-840 (dag-r1.js, started 12-20 at about 19:05) saw NM-S1 pass at eda13ce37 and started NM-S2's first fix round. Earlier status lists left this DAG out.
   - The nm-s2 worktree holds NM-S1's head with build merged in (aa889815f).
   - The DAG holds every package from NM-S2 to NM-K. Each starts when its 4.1 dependencies pass.
   - **NM-S1b is not in the DAG,** because it was added after launch. I start it when NM-K passes, using its PKGS entry in resume-r1.js.

## QF-C1 and BG-SV2 passed and join INT-1226 (main session, 2026-12-21, about 03:23)

1. **QF-C1 passed review 9 at 8b5a2b765** (wf_734e7684-91d; qa/reviews/QF-C1-9.md).
   - Build is merged in. The conflict fix in merge 51fe94142 has not changed since.
   - Two guard fixes, three lines in all:
     - G-05: the network switch's font size is the 12 px token, the same size as before;
     - G-16: its tooltip is the app's Tip, with the same text.
   - Without the fixes, native-mac-guards fails 2 tests.
   - The feat-html-files-as-pages e2e spec was not re-run. INT-1226's Playwright step covers it.
2. **BG-SV2 passed review 2 at 02e8a8976** (qa/reviews/BG-SV2-2.md).
   - Build bbd7b0f67 is merged in. In contract.test.ts, build's side is kept along with the package's own additions.
   - Its 15 test files pass: 317 of 317.
   - Without the digest.ts change, two contract tests fail. Part (e) of contract.test.ts also fails on build itself, so this package fixes build.
   - **The failures the fixer left (v3, slots and two desktop files) did not come back in the reviewer's run.**
     - The three slots tests already fail on build: INT-1224's failure lists for base and merged both name them.
     - The two desktop files fail only because test:scoped does not pass `--experimental-test-module-mocks`. BG-TS, in INT-1225, adds that flag.
     - INT-1226 compares the merged tree with its base, so none of these counts against BG-SV2.
3. **Fit** (scratchpad batchfit-1226a.txt).
   - I checked 13 heads together against build bbd7b0f67:
     - the six INT-1225 heads;
     - LG-TABS, NM-S1, QF-C1 and BG-SV2;
     - the current heads of the three packages still in fix rounds: GP-2 bbb28d9a6, INT-2 383a3cf97 and QF-A b810ad037.
   - All 78 pairs are clean. INT-2 and BG-SV2 no longer conflict in contract.test.ts.
   - **INT-1226 so far:** LG-TABS, NM-S1, QF-C1 and BG-SV2.
     - GP-2, INT-2 and QF-A join if they pass before it starts.
     - It starts once INT-1225's safe packages land.
4. **Merge rounds this unlocks:**
   - QF-H's (ipc.ts) once QF-C1 lands;
   - QF-M's once QF-F1 lands with INT-1225.

## LG-RAIL and BG-DD judged after four reviews each; no guard change (main session, 2026-12-21, about 03:28)

1. **LG-RAIL needs round 7** (native-mac/reviews/LG-RAIL-main7.md; fix heads ed40ac504 → f46f340bd).
   - Blocking items:
     - merge build;
     - at 760x480 with the memory notice showing, the active Bot must stay visible (after-r6 showed only a sliver);
     - the Update dialog's strings go back through t();
     - "Not checked yet." when there is no status;
     - before and after shots with the capture tool (`--force-pressure`, `--size 760x480`);
     - a baseline of three e2e specs on build;
     - the PR body.
   - **Kept:** the three-button foot, railMin 220, and the rule that LG-RAIL merges after GP-5.
2. **The round 5 fixer used `python -c` and `sed -i`** inside its own worktree.
   - The guard's README allows `sed -i` inside write zones; it is blocked only by the rule write-outside-zone. So the guard behaved as designed.
   - **Guard:** no change (the matcher and rules stay as they are).
   - **Review 7:** re-reads `git diff 7d5d06444 bec281ba7`, the round with those edits.
3. **BG-DD needs round 5** (qa/reviews/BG-DD-main5.md, at 346ccd479).
   - **Blocking items:**
     - merge build;
     - the fitted placeholder always keeps "Message <name>" whole, while the aria-label keeps the full text;
     - real seeded shots at 760x480 and large;
     - retake the empty PR-rows shot;
     - the PR body.
   - **Accepted:** the stash toast clip predates this package; the code-session shots may be large size only; the ctx ring test stands.
4. Both rounds run in w9c9qcren (wf_57d585db-4db).

## INT-1225 landed in full; INT-1226 started; QF-M merge round (main session, 2026-12-21, about 03:45)

1. **All six INT-1225 packages are in build.** Build is now 05f2bb194, with tree 98d8742880d2b7f0b74d5a1daf038c78d3e57b2e, the same tree INT-1225 tested and the verifier checked.

   | Package | PR | Merge commit |
   |---|---|---|
   | QF-I | #1793 | ca515ac72 |
   | TAB-2 | #1807 | c6d9421e6 |
   | MA-2 | #1808 | a146b5c25 |
   | TAB-2b | #1809 | 29c6653fe |
   | BG-TS | #1810 | 4dcdcff75 |
   | QF-F1 | #1811 | 05f2bb194 |

   After each merge, the build tree equalled INT-1225's tree for that step (the six first-parent trees of the INT-1225 merge).
2. **GitHub refused TAB-2 with "merge conflicts", although git merges it cleanly.**
   - **Cause:** the branch and build had two merge bases (68a506a21 and ee6274d5c), a criss-cross left by the stacked QF-I merges. TAB-2b had three. GitHub refuses a merge it cannot do from a single base.
   - **Fix:** I merged origin/build into the branch in its own worktree: TAB-2 → 218a8e902, TAB-2b → 0adbded41. Each was conflict-free.
   - **Check:** I pushed only after checking that the merge commit's tree equals INT-1225's tested tree for that step (TAB-2: 841e8f155…; TAB-2b: 341ea7a6c…). So no untested content landed.
   - **For later:** when GitHub refuses a stacked package that merges cleanly, check `git merge-base --all`. If there are several bases, merge build into the branch, compare the tree with the INT step, and only then push and land.
3. **INT-1226 started** (w2fny636w, wf_a7d7bd21-d50; brief recovery/briefs/int-1226.md).
   - **The eight packages, on build 05f2bb194, in merge order:**
     1. QF-A b810ad037
     2. QF-C1 8b5a2b765
     3. INT-2 383a3cf97
     4. BG-SV2 02e8a8976
     5. BG-SV3 bbcdf9398
     6. NM-S1 eda13ce37
     7. LG-TABS 09e706da2
     8. GP-2 bbb28d9a6
   - **Joined since the last note:**
     - GP-2: review 5 passed at bbb28d9a6 (wnd57b4k1);
     - INT-2: review 3 passed (w9edqq6t8);
     - QF-A: review 12 passed (w9edqq6t8);
     - BG-SV3: review 2 passed at bbcdf9398, but it was never put in a batch.
   - **Checks:** batchfit-1226b found all 28 pairs clean. stackcheck found only the known stacks (INT-3a and INT-3b on INT-2, QF-A2 on QF-A).
   - **The base suites are not re-run.** Build's tree equals INT-1225's merged tree, so INT-1226 reuses those logs (i25-m-*) and uses the int-1225 worktree for base re-runs.
   - **New checks in the brief:**
     - the NM-S1 sweep check on the merged tree;
     - three runs on each tree of native-mac-guards, design-tokens and i18n;
     - feat-tabstrip-chrome on both trees.
4. **QF-A2 passed review 4 at cdd551533** (dag ww39wpjrw).
   - It was built on an older QF-A head, so it lacks QF-A round 12 (b810ad037, a test-only change).
   - A merge-tree of the two is clean.
   - **Decision: no separate merge round.** QF-A lands with INT-1226; then QF-A2's reviewed head goes into the next INT batch, merged on a build that already holds QF-A's final head. That INT run tests exactly what a merge round would.
5. **QF-M merge round 3 started** (wakfuntmy, wf_89ca1f29-27c; note qa/reviews/QF-M-merge.md).
   - **Conflicts:** six files conflict with build, from QF-E2, QF-F1 and INT-1.
   - **Duplicate module:** QF-M's sec-4-02 added `protocol/ownerFields.ts`, while build already has `protocol/ownerKeys.ts` for the same purpose.
   - **Decision:**
     - keep build's module and its TRUST/CONFIG split (plugins may migrate plugins, codeRunsOn, codingEngine and codingModel);
     - port only what build lacks, each with a test that fails without it.
6. **Still waiting:**
   - QF-H's merge round, until QF-C1 lands with INT-1226;
   - TAB-3 and TAB-4, which must merge build now that TAB-2 and TAB-2b have landed. Their DAG (wf_11fad2de-4cd) is in TAB-4 fix 2.

## GP-5 judged after four reviews; INT-1227 order (main session, 2026-12-21, about 03:55)

1. **GP-5 used its four reviews in wf_60181f9e-d41 without being judged** (review 4 at 831baade6). I missed it, because that DAG keeps running its other nodes.
   - Review 4 found nothing broken. Every blocking item was a run or shot that heavy.sh pressure had kept anyone from doing.
   - The note is qa/reviews/GP-5-main5.md. Round 5 runs as w1gwoigz7 (wf_fa93b587-e69).
   - **What round 5 does:**
     - merges build and NM-S1's head eda13ce37 (stacked: NM-S1 lands first with INT-1226, and both change the coding header in tab.css);
     - checks the merged cascade;
     - runs the spec in four projects, with proof that it fails without the fix;
     - takes shots at large and 760x480, the window minimum per window.ts:143–144, including the widest seeded header with Increase Contrast and Reduce Transparency;
     - adds the two missing palette tests.
   - **For later:** when a DAG node ends changes-after-4-reviews while the DAG keeps running, look for it in the journal (verdict lines). Its completion notification only comes when the whole DAG ends.
2. **Passed and waiting for a batch:**
   - TAB-3 passed review 3 at 84c5560f5;
   - INT-3a passed review 2 at 89e9a77c9;
   - INT-3b passed review 1 at 50671b35c;
   - QF-A2 passed review 4 at cdd551533.
3. **Fit** (scratchpad batchfit-1227a.txt): these four plus GP-5 against build 05f2bb194 and the eight INT-1226 heads. Three conflicts:
   - BG-SV3 × TAB-3 in slots.test.ts;
   - TAB-3 × INT-3a in builtin.ts;
   - TAB-3 × INT-3b in builtin.ts.
4. **Order:**
   - INT-1227 takes QF-A2, INT-3a and INT-3b from their reviewed heads, plus GP-5 and QF-M if they pass in time.
   - TAB-3 then gets one merge round, after INT-1226 (BG-SV3) and INT-3a/3b have landed, so it settles both conflicts at once. TAB-4 then merges TAB-3's new head.
   - INT-3a and INT-3b were reviewed on INT-2's older head. INT-2's final head (383a3cf97) lands first, so INT-1227 tests them on top of it, as with QF-A2.

## MA-3 and BC-3 judged after four reviews; their chain restarted (main session, 2026-12-21, about 04:10)

1. **The BC-3 DAG (wf_9944b577-15b) ended with MA-3 and BC-3 both at changes-after-4-reviews**, so none of their six dependents started.
2. **MA-3** (qa/reviews/MA-3-main5.md, at a606bd537):
   - **Blocking:**
     - merge build; it conflicts in plugins/local/index.ts and runtime.ts with MA-2's 6919b1906 and 95ad3438f;
     - re-verify on the merged head, against build's failure lists.
   - **Two minors become blocking**, because they make a model's abilities wrong:
     - `gemma3:1b` and `gemma3:270m` read as vision models;
     - `imageResults` ignores the owner's vision correction.
   - **Left as they are:** `offersScreen`'s provider argument and the "Test this model" button (both in the PR body).
3. **BC-3** (qa/reviews/BC-3-main5.md, at 72ac9a477):
   - **The scoped failures from review 4:**
     - the three slots tests fail on build 05f2bb194 too, so they are pre-existing (i25-m-server.names lines 15, 19 and 58);
     - snapshot.golden passes on build, so after the merge it must pass on BC-3's head;
     - loop.test.ts was cancelled at the 120 s timeout under load, and is re-run alone.
   - **New blocking item:** a box still on image :2 must get the rebuild answer, with a test.
   - **Real-box Docker checks** (image :3, xdotool, xclip under docker exec, mousepad, gtk-launch) cannot run here: there is no Docker daemon and no xdotool or xclip. They become owner manual QA in the final report and do not block.
   - **BC-3's four minors go to BC-4.**
   - **Rule slip:** a read-only `git stash list`, which the guard allows by design. No guard change.
4. **Restart:** dag-r1 runs again as wt2bw9576 (wf_7fd7a73a-515).
   - **Nodes:**
     - MA-3 and BC-3 (round 5);
     - MA-4 after MA-3; MA-5 after MA-3;
     - BC-4 after BC-3;
     - BC-5 after BC-4 and MA-3;
     - MA-6 after MA-3 and BC-5;
     - BC-6 after BC-5.
   - **No ext waits:** BC-1, BC-2, MA-1 and MA-2 are all in build.

## INT-1226 judged: six packages landed, two sent back, QF-H merge round, CORE-1 added (main session, 2026-12-21, about 06:20)

1. **INT-1226 verdict** (recovery/INT-1226.md; workflow w2fny636w):
   - It tested eight heads merged on build 05f2bb194, giving merged tree b7e9537ec.
   - Typecheck had 0 errors.
   - The batch turns 32 of build's 61 server failures green.
   - Of the four failures only on the merged tree, three are flaky or pass alone. The fourth is an NM-S1 regression.
   - The verifier agreed, with three minor points.
2. **Landed at 06:12-06:13, pinned to the tested heads, with merge commits.** Each build tree after a landing equals INT-1226's step tree:

   | Package | PR | Build | Tree |
   |---|---|---|---|
   | QF-A | #1767 | a63957161 | e6f36b7a… |
   | QF-C1 | #1770 | d3b002776 | 62787def… |
   | INT-2 | #1812 | d261ad473 | 9f468e05… |
   | BG-SV2 | #1813 | 7d592dc70 | cf25fc93… |
   | BG-SV3 | #1814 | b9bb64c19 | d82322b2… |

   - **GP-2 (#1815) landed after BG-SV3** (build 64e5c75a4). In the INT order it came after NM-S1 and LG-TABS, so its tree is the merge-tree of build and GP-2, 7d3204ae4. That tree has not been tested whole. INT-1227 runs full base suites on it.
   - GP-2 touches no file that NM-S1 or LG-TABS touch.
   - Every package had a single merge base, so no criss-cross fix was needed.
3. **Two packages go back for a small round:**
   - **NM-S1** (native-mac/reviews/NM-S1-int1226.md): docs/ui/REFERENCE.md was not regenerated, so uiReference.test.ts fails 3/3. The round reruns `pnpm ui:ref` after merging build, and also checks that no removed token is still used.
   - **NM-S1's WIP snapshot commit 896fd2b85** holds 43 CSS files of its own work; the secret scan found only a CSS comment containing the word "token". It is accepted, and history is not rewritten.
   - **LG-TABS** (native-mac/reviews/LG-TABS-int1226.md): its own new spec feat-lg-tabs-surfaces fails one of five tests every time ("Terminal tabs", `ntp-start-coding` not stable), on its own head too. A package does not land while its own new test fails. The round finds the cause by measuring (endless motion means a CSS fix; an entrance animation that build also has means waiting for animations in the test, with no `force` and no sleep).
   - **LG-TABS's same-title commits 73817b3c2 and e43a32410** have different content, so both stay. The PR body gets a line about them.
   - **Restarted** as resume-r1 w5h5e0ti2 (wf_85e60a4b-2f9): NM-S1 and LG-TABS round 6.
   - GP-5 and NM-S2 then merge NM-S1's new head.
4. **QF-H merge round 7** (qa/reviews/QF-H-merge.md): NM-D1, QF-J and QF-C1 are all on build, and the one conflict is in desktop main/ipc.ts.
   - The round keeps both sides.
   - QF-H's path confinement must also cover any file-path IPC handler that build added.
   - Restarted as resume-r1 wm6nj1b8o (wf_be524536-116).
5. **New package CORE-1** (PACKAGES-R1.md, section CORE-1; resume-r1 wn3r2hq9v, wf_5e3c94e2-a1e):
   - coreimports.test.ts has been red on build, so it could not catch new violations. Three got in: QF-A's inbox.ts comparisons to 'botcomputer', and TAB-2's router.ts import of plugins/local plus its comparisons to 'local'.
   - CORE-1 adds a generic hook, moves the two features behind it, and turns the ratchet test green. After that, any INT run catches a new violation.
   - The PR bodies of #1767 and #1814 name CORE-1 as the follow-up.
6. **New rules in pkg-common.md:**
   - regenerate REFERENCE.md whenever styles.css or ui.tsx changes;
   - never add a coreimports allowlist entry, and check your own diff until CORE-1 lands.
7. **Timestamps:** the NM-S1, LG-TABS and QF-H notes first carried guessed times (04:40 and 04:45). They were corrected to the system clock (06:14 and 06:15).

## TAB chain judged, TAB-3 stacked on INT-3b, LG-RAIL and BG-DD passed, BASE-1227, UI-1 (main session, 2026-12-21, about 07:08)

1. **The TAB scheduler run wf_11fad2de-4cd ended.**
   - TAB-1, TAB-2 and TAB-2b passed and are in build. TAB-3 passed review 3 at 84c5560f5.
   - TAB-4 ended at changes-after-4-reviews (head 63299d885). Review 4 found nothing wrong in its code. It stopped on a stale base (a slots.test.ts conflict with build) and on checks that were not re-run.
   - TAB-5 to TAB-10 never started.
2. **TAB-3 merge round 4** (qa/reviews/TAB-3-merge.md):
   - Batchfit on 64e5c75a4 showed two conflicts:
     - TAB-3 and TAB-4 against build, in slots.test.ts (BG-SV3);
     - TAB-3 and TAB-4 against INT-3a and INT-3b, in builtin.ts (about three lines each).
   - INT-3a, INT-3b and QF-A2 all merge cleanly with build.
   - **Decision:** TAB-3 merges build and INT-3b's head 50671b35c, which contains INT-3a, so it is now stacked on INT-3b. Both conflicts are then resolved once, not again in two later merge rounds for TAB-3 and TAB-4. The cost: TAB-3 and TAB-4 land only after INT-3a and INT-3b.
   - **Promoted to blocking:** review 3's minor about isSecretPath. It misses files inside a `.env/` folder, and names with a trailing space, NUL or zero-width character. The completion plugin must never send a secret file's text to a model.
   - The round must also explain the unexplained strategy.test.ts failure.
3. **TAB-4 round 5** (qa/reviews/TAB-4-main5.md), after TAB-3's round. Four minors that every review since review 1 carried are promoted to blocking:
   - Next-line suggestions set to One line drop an answer that starts with a newline. That breaks exactly what the owner asked for.
   - A pause whose `until` has passed (the daily cap's midnight) lasts until the app reloads.
   - Changes made by code leave a stale ghost that Tab could accept.
   - clipGhost forces layout on each keystroke: measure it, and fix it if p95 is over 4 ms.

   The round also has to stop the e2e flakes: three clean runs with small-dark. Undo showing the cached ghost again stays minor, because common editors do the same.
4. **The TAB chain was restarted** as dag-r1 wlmxa43t1 (wf_e634c86f-3b0).
   - Order: TAB-3, then TAB-4, then TAB-5 and TAB-6, then TAB-7 and TAB-8, then TAB-10.
   - TAB-1 and TAB-2b are in build, so they were dropped as dependencies.
5. **LG-RAIL passed review 7 at cc316e03b, and BG-DD passed review 6 at e9162a466** (w9c9qcren).
   - I looked at LG-RAIL's round-7 sheets and sent the owner the before and after (default size, glass and solid) and the 760x480 sheet with a notice. The rail keeps each Bot's icon, and the foot has only +, Library and Settings. Nothing overlaps at 760x480.
   - Both packages conflict with NM-S1's CSS sweep, and so with GP-5, which carries NM-S1.
   - **Order** (the rule INT-1226 set):
     - NM-S1 lands first;
     - BG-DD then gets a merge round that re-runs the sweep check;
     - LG-RAIL still lands after GP-5 (LGR-7), with a merge round and the sweep check.
6. **INT-1227 is split in two.**
   - **BASE-1227 runs the base suites now** on 64e5c75a4 (wmh8g1sa7, wf_0fc82266-6e7; brief recovery/briefs/base-1227.md). That tree is untested as a whole, because GP-2 landed without NM-S1 and LG-TABS.
   - **The merged run starts when the current rounds return.** It will reuse BASE-1227's results.
     - Ready now: QF-A2 cdd551533, INT-3a 89e9a77c9 and INT-3b 50671b35c.
     - They join if they pass: NM-S1, LG-TABS, QF-H, CORE-1, QF-M and GP-5.
7. **BG-DD's owner call, decided here instead of asked.**
   - The question was whether to fix two problems on build.
   - Decision: yes. They become package UI-1 (PACKAGES-R1.md "UI-1"), with the stash toast and the cut sidebar row:
     - the model chip's fallback link "Use …" is invisible on the light theme, because the legacy alias `--accent-text: var(--accent-fg)` is wrong;
     - the stash toast truncates at 760x480;
     - the selected sidebar row is cut off at 760x480 with the PR panel open.
   - UI-1 is in PKGS, but it starts only after NM-S1, GP-5, LG-RAIL and BG-DD have landed.

## QF-H passed its merge round (main session, 2026-12-21, 07:36)

- **QF-H passed review 7 at 752bad785** (qa/reviews/QF-H-7.md; workflow wm6nj1b8o).
  - The ipc.ts resolution keeps both sides.
  - Build's file-path IPC handlers are now confined by real path:
    - downloadFile and readTextFile were checked on the written path only; they now resolve links;
    - startFileDrag and openInEditor were already confined.
  - fileOps.confine.test.ts fails on build's fileOps.ts.
- **It joins INT-1227.** Its head equals origin, it has one merge base, and it is clean with build and with QF-A2, INT-3a and INT-3b.
- **PR #1775's body must say what the owner will notice:** a home or temp folder that is a link to another volume (for example ~/Projects pointing to /Volumes/x) can no longer be downloaded from or read through the app. That matches how Open and drag already behave. The reviewer listed it as a minor item, and it stays as designed, because confinement by real path is the point of sec-9.

## NM-S1, LG-TABS and CORE-1 passed; INT-1227 launched with seven packages (main session, 2026-12-21, 07:48)

1. **NM-S1 passed review 6 at 15da7dc2a** (native-mac/reviews/NM-S1-6.md).
   - It merged build 64e5c75a4 and committed a regenerated docs/ui/REFERENCE.md. The reviewer re-ran `pnpm ui:ref` and `git status` stayed clean.
   - None of the removed tokens is still used outside the sweep test's own input strings. The sweep check reports 0 files.
   - Six design tests fail, and they fail on build too.
2. **LG-TABS passed review 6 at 2c151e33f** (native-mac/reviews/LG-TABS-6.md). Only the spec changed this round.
   - **Cause of the INT-1226 failure:** in small windows the coding session's chat drawer (`.cs-chat.over`, stage.css) covers the New Tab page. The test now presses Cmd+O (Full layout) first and checks that the drawer is gone. Proof of failure: the old spec fails.
   - **Results:** small-dark 15/15 and large-dark 15/15, three runs each.
   - The fixer skipped the measurement INT-1226's note asked for and diagnosed from Playwright logs; the reviewer accepted that.
   - **Decision:** accept it for LG-TABS, because the cause is outside its files. The product problem becomes UI-1-04, which must reproduce it by measurement first, and then remove the Cmd+O step from the spec.
3. **CORE-1 passed review 1 at 69ec29dd9** (qa/reviews/CORE-1-1.md).
   - **inbox.ts:** a generic `inbox.approvalSummaryMax` hook replaces the botcomputer id check. It applies only to built-in plugins, checked by object identity, so a plugin registered at runtime as `botcomputer` stays at 300. Values are clamped to 300..5000.
   - **router.ts:** a completer registry replaces the import of plugins/local and the new `'local'` comparisons. The line-29 comparison stays allowlisted.
   - **coreimports.test.ts passes.** A stale claude.ts allowlist line was deleted, and no entry was added.
   - **Full server suite:** 6864 pass, 5 fail, and none of the five is CORE-1's:
     - remote.integration timed out with build's files too;
     - promptbudget fails twice, and both are on build's list;
     - bridge.reconcile passes when run alone.
   - **Follow-up, given to TAB-3** (PACKAGES-R1.md, CORE-1 "Follow-up for TAB-3"): the router memoises a missing completer.
4. **INT-1227 launched** (w8ac1pxvv, wf_01fe075b-dab; brief recovery/briefs/int-1227.md).
   - **Order:** QF-A2 cdd551533, INT-3a 89e9a77c9, INT-3b 50671b35c, QF-H 752bad785, NM-S1 15da7dc2a, LG-TABS 2c151e33f, CORE-1 69ec29dd9.
   - **Checks:** each head equals origin and its passing review's head, and has one merge base with build. merge-tree is clean on all 21 pairs.
   - **Base:** it takes its base results from BASE-1227, which is still running, and waits for them before comparing.
   - **Ports:** 48881 to 48889 for the run and 48891 to 48899 for the verifier. Earlier jobs used 48711 to 48871.
   - **Held back:** GP-5, QF-M, BG-DD, LG-RAIL, the TAB chain, NM-S2 onwards, INT-4, GP-6a, the MA and BC chains, and UI-1.
   - **Checked fit:**
     - TAB-3's merge round has already pushed c89dbb664, which merges build and INT-3b. It is clean against build, INT-3b and CORE-1.
     - TAB-4 still conflicts with build in slots.test.ts. Its round 5 merges TAB-3's new head.
5. **After INT-1227 lands:**
   - BG-DD gets its merge round over NM-S1's sweep;
   - GP-5 and NM-S2 merge NM-S1's landed head;
   - TAB-3 merges build and takes the CORE-1 follow-up.

## QF-M passed review 6 but goes back for round 7; a rule on "fails on build too" (main session, 2026-12-21, 08:12)

1. **QF-M passed review 6 at 33184ede5** (qa/reviews/QF-M-6.md; workflow wakfuntmy, reviews 3 to 6).
   - Its branch is current with build 64e5c75a4 and has one merge base.
   - merge-tree is clean with build and with all seven INT-1227 packages (28 pairs).
2. **Its fixer and four reviewers said contract.test.ts (e) "is red on build too". That was wrong.**
   - They compared against build 05f2bb194.
   - BG-SV3 (#1814) later made (e) green by naming the safe raw-ctx sites in a shrink-only `RAW_CTX_SITES` list.
   - BASE-1227's log for 64e5c75a4 shows all three (e) tests pass (/private/tmp/claude-501/i27-b-server.log:28328, 28334, 28340).
   - QF-M's new `ctx.gate.ask` in claude-code/schedtools.ts (sec-7-08) sits in 13 other plugins' import closures. Those plugins lack the gate capability, so QF-M would turn (e) red on build. INT-1228 would have caught it as a merged-only failure, but it is cheaper to fix now.
3. **Decision: QF-M round 7** (qa/reviews/QF-M-main7.md; wdjr6mo3o, wf_95b3624c-b09).
   - **Blocking:**
     - make (e) pass without adding to `RAW_CTX_SITES` or `GATE_PLUGINS`, keeping sec-7-08 as it is;
     - make the setup-action stage text name only commands that will run. Today it lists unpinned commands that `runAutomatic` skips, so the owner would read that they ran.
   - **Cost:** none. QF-M could not land before INT-1228 anyway, because INT-1227 was already running. I did not restart INT-1227 to add QF-M: stopping a running integration risks leaving its background test processes behind, writing to the same logs.
4. **New rule in pkg-common.md ("Tests"):**
   - "It fails on build too" counts only when it is shown on today's origin/build commit: the newest BASE logs, or a run in your own scratch worktree. Reviewers must check that evidence.
   - Shrink-only lists never grow: the coreimports allowlist, RAW_CTX_SITES, GATE_PLUGINS, and any list whose comment says it may only shrink.
5. **UI-1 grew to five items.** UI-1-05: the Settings > Projects Repositories row runs the repository name into the next text, seen in QF-M's shots. It must be reproduced on build first.
6. **BASE-1227's server run is finished:** 6907 tests, 6837 pass, 30 fail (/private/tmp/claude-501/i27-b-server.names). Its report is still being written.

## GP-5 passed review 7; merge rounds for GP-5, LG-RAIL and BG-DD start before NM-S1 lands (main session, 2026-12-21, 08:20)

1. **GP-5 passed review 7 at 354a3c65f** (qa/reviews/GP-5-7.md; workflow w1gwoigz7, reviews 5 to 7).
   - It carries NM-S1 at eda13ce37, not NM-S1's final head 15da7dc2a, and it is 63 commits behind build.
   - Its round 6 changed styles.css in 12 places and rewrote the design tests so build's six failing design tests pass.
2. **The six design tests fail on today's build.** BASE-1227's /private/tmp/claude-501/i27-b-desktop.names lists them on 64e5c75a4. So NM-S1 was right that they are on build, and GP-5's round 5 was wrong to blame NM-S1. This is the same mistake QF-M made, and the new pkg-common rule addresses it.
   - **Decision:** GP-5 keeps those fixes. Build's design tests go green when GP-5 lands. The tweaks are owner-visible but small (toast padding 18 to 16 px, sheet tab padding, library row focus fill). The PR body must list every one in a table.
   - The composer test was rewritten for the ComposerShell, which replaced the old box. That is right, but it lost the height check, and round 8 must add one back. A test may be updated to a deliberate new design. It may not lose coverage.
3. **merge-tree results against NM-S1's head 15da7dc2a** (`batchfit.mjs origin/feat/native-mac-nm-s1`):
   - GP-5 is clean.
   - BG-DD conflicts in bookmarksbar.css, tab.css and styles.css.
   - LG-RAIL conflicts in hostpressure.css, rail-resize.css, liquid-sidebar.css and a waiting/ file.
   - GP-5 x BG-DD conflicts in those same three files, plus design-qa.test.ts and design-tokens.test.ts (GP-5's own design-test edits).
   - GP-5 x LG-RAIL conflicts only in the NM-S1 sweep files.
4. **Decision: start the merge rounds now, against NM-S1's head, instead of waiting for INT-1227 to land NM-S1.**
   - This saves one to two hours on INT-1228.
   - **The risk:** if INT-1227 sends NM-S1 back, these branches merge NM-S1 again.
   - dag-r1 run wf5b42in2 (wf_89f70912-a88):
     - **GP-5 round 8** (qa/reviews/GP-5-main8.md): merge 15da7dc2a, regenerate REFERENCE.md, add back the composer height check, keep the sweep clean, rewrite the PR body. Ports 48911 to 48919.
     - **LG-RAIL round 8** (native-mac/reviews/LG-RAIL-main8.md): merge 15da7dc2a, keeping NM-S1's tokens in the four conflicting files; run the sweep check, uiReference and its e2e on the final merge; new sheets only if a value LG-RAIL owns changed. Ports 48931 to 48939.
     - **BG-DD round 7** (qa/reviews/BG-DD-main7.md) starts after GP-5's round passes. It merges GP-5's new head, which resolves the NM-S1 sweep and GP-5 design-test conflicts in one round. BG-DD is then stacked on GP-5. Ports 48921 to 48929.
5. **Landing order for INT-1228:** NM-S1 (in INT-1227), then GP-5, then BG-DD and LG-RAIL.
   - LG-RAIL lands only if GP-5 lands, in the same batch or earlier. The rail foot drops the PR and Issues buttons, and GP-5 gives those pages their place in coding tabs.
   - After the rounds, the main session checks LG-RAIL against GP-5's new head. If they conflict, LG-RAIL merges GP-5's head.
6. **UI-1 grew to seven items:**
   - UI-1-06: at 760x480 the side-chat tile touches the send button by about 2 px;
   - UI-1-07: a transcript timestamp draws over the "Config dir" line.
   - Both must be reproduced on build first.

## The owner said "stop, focus on merging finished work now" (main session, 2026-12-21, 09:21)

1. **Owner's words (about 08:25):** "stop / focus on merging finished owrk now", then "and give me a list of things i need to keep doing".
2. **Stopped the four workflows that were building or fixing unfinished packages:**
   - the TAB chain wlmxa43t1. TAB-3's merge round had passed review 4 at c89dbb664 before the stop; TAB-4's round 5 was cut off;
   - the native-Mac chain wk1cgg0wd (NM-B2 fix 2 was running);
   - the INT-4, GP-6a and INT-5a chain w692w7j4e (INT-5a fix 2 was running);
   - the MA and BC chain wt2bw9576 (BC-5 fix 2 was running).
   - None of those packages is restarted until the finished work has landed.
   - **Kept running, because each leads straight to a landing:** BASE-1227; INT-1227; QF-M round 7; the GP-5, LG-RAIL and BG-DD merge rounds (wf5b42in2).
3. **Cleaned up orphaned processes, killed by PID.** All were ours, in our worktrees, with parent 1:
   - three test servers from MA-3 and MA-4, 11 to 12 hours old, on ports 58610, 61996 and 60580;
   - one fake-CLI helper from MA-3, which needed SIGKILL;
   - one test run from GP-2's worktree that had hung for 13 hours.
   - **Not touched:** the owner's Tabs.app, pid 81939 on port 4000.
   - Free memory went from 41% to 61%.
4. **INT-1227's early results** (handoff/INT-1227.md at 09:18):
   - **Clean:** the seven merges, typecheck, the sweep check, desktop (failures the same as base), uiReference three times, and the guard tests.
   - **Two regressions, both attributed with prefix trees** (qa-tmp/attr1227.result):
     - **INT-3a** fails mcp/stdio.test.ts "creation paths", because integrations/index.ts imports mcp/servers.js and that test lists every file outside the mcp plugin that may touch the server store. INT-3b and TAB-3 add no other importer.
     - **QF-H** adds two coreimports entries: jobs.ts imports claude-code/git.js, and uploads/extract.worker.ts imports files/inspectjob.js. Review 7 missed them, because the test was already red on build. CORE-1 clears build's three entries, so with CORE-1 landed, QF-H would turn the test red again.
   - **Decision:** fix only those two, now, in parallel with the end of INT-1227: whx9vilqq (wf_ce792efe-c4b); notes qa/reviews/INT-3a-int1227.md and QF-H-int1227.md. Neither may grow an allowlist.
5. **Landing plan:**
   - land INT-1227's safe packages as soon as its report and verifier are in (likely QF-A2, NM-S1, LG-TABS and CORE-1);
   - then INT-1228 with whatever has passed by then: INT-3a, QF-H, INT-3b, TAB-3 (c89dbb664, passed review 4), QF-M, GP-5, BG-DD and LG-RAIL;
   - INT-3b and TAB-3 carry the old INT-3a, so the main session checks that they still merge cleanly onto a build with INT-3a's fix;
   - the checkpoint install follows those landings.

## The owner waived QA: "no qa just push everything now" (main session, 2026-12-21, 09:50; updated 09:58)

1. **Owner's words, about 09:30 to 09:45:**
   - "just push everything and then ill test it later and get me a list of things to check and then a list of things that we still need to do";
   - "also done": the gh token now has the workflow scope;
   - "no qa just push everything now and then get me a list".
2. **Interpretation:** merge into build every package that passed an adversarial review at least once, at its newest head, with no further QA. Push everything else to GitHub without merging it. Packages that never passed review still have open blocking findings, so they stay unmerged and go on the to-do list. Treat this as a one-time waiver, not a standing rule.
3. **Stopped:** INT-1227 (w8ac1pxvv), BASE-1227 (wmh8g1sa7), QF-M round 7 (wdjr6mo3o), the GP-5/LG-RAIL/BG-DD dag (wf5b42in2) and the INT-3a/QF-H fix run (whx9vilqq).
4. **Landed (build went from 64e5c75a4 to 49c6c2cfd):**
   - From INT-1227, at the tested heads: QF-A2 #1816, INT-3a #1817, INT-3b #1818, QF-H #1775, NM-S1 #1819, LG-TABS #1820 and CORE-1 #1821.
   - Found by a scan of every PKGS entry's newest review (scratchpad passscan.mjs): BC-3 #1823, BC-4 #1824, INT-4 #1827 (criss-cross merge c596114c6) and MA-3 #1828. MA-3 went in at 5c902bc68: a merge with build plus the removal of a duplicate key.
   - GP-5 #1825 at 1101568b8. That includes round 8's unreviewed merge of NM-S1 and its composer test.
   - LG-RAIL #1826 at d131161b1: round 8's unreviewed merge of NM-S1, which the stopped fixer had committed but not pushed.
   - TAB-3 #1822 (criss-cross merge c9c0dc231).
   - BG-DD #1829 at 0c97019ee (merge with build; `.lib-lrow` selected fill is build's `--fill-2`).
   - QF-K-WF #1830: QF-K's reviewed .github edits on fix/qf-k-workflows, 11cf3856c.
   - QF-M #1831 at 8dcb69f33. That includes round 7 (unreviewed) and a merge with build.
   - NM-S2 #1832 at 4eca3c653. Its merge with build took build's side in 11 CSS files, then re-ran scripts/nm-s2-sweep.mjs (both sweep checks report 0 files; desktop typecheck clean). Hand edits outside the sweep were not compared line by line.
   - Resolution agents ran resolve-1221.js and one NM-S2 agent, all doing merge and typecheck only.
5. **Problems these landings brought in** (all on the to-do list):
   - INT-3a fails mcp/stdio "creation paths".
   - QF-H adds two coreimports entries.
   - QF-M still fails contract.test.ts (e).
   - GP-5's round 8 leftovers: ui:ref, sweep check, e2e.
   - LG-RAIL's nm-s1-layout test fix is unfinished (WIP snapshot).
   - The INT-4 merge put a duplicate `PUT /api/apps/mcp/servers/:id/trust` key in routeclass.test.ts, which broke the server typecheck. MA-3 removed it before QF-M landed.
   - No integration run covered any of these merges.
6. **Pushed to GitHub (sweep.mjs):**
   - 6 branches whose commits were only local: bc-5, int-5a, ma-4 (new), ma-5 (new), nm-d2 and tab-4. QF-M, GP-5 and LG-RAIL had been pushed before.
   - 7 snapshots of stopped worktrees, made through a temporary index, under refs/backup/20261221/wip/: intg-3a, intg-5a, lg-rail, ma-5, nm-b2, qf-qf-h and tab-4.
   - audit-1219's text records as refs/backup/20261221/audit-1219: 1451 files, 28 MB. Images, logs and jsonl are left out, and so is the owner's screenshot.
   - Nothing else needed pushing. The owner's Tabs session branches and the empty agent branches hold no commits that GitHub lacks.
7. **Cleanup:** killed three more orphans by PID: two test servers from qf-qf-m and a qlmanage from qf-qf-h. The owner's app (pid 81939, port 4000) was not touched.
8. **The repository is public (found 09:51).**
   - `gh api repos/natejly/tabs` reports `"visibility":"public"`. The repo events show the owner made it public on 2026-10-21. So refs/backup/20261221/audit-1219 is publicly fetchable.
   - The 12-20 proposal (section "Push, handoff notes, INT-1223", item 2) assumed a private repo and asked for a secret scan first. sweep.mjs ran no scan.
   - The scan run afterwards, on tree ba2186f6b:
     - no tokens or keys; the one hit, in recovery/briefs/push-all-3.md, is AWS's documented example key AKIAIOSF…;
     - no email addresses;
     - no text from the owner's screenshot; only its file name appears.
   - What is exposed: INCIDENT-1220.md (which home folders exist, and that the Mac has no Time Machine) and guard-dev (the guard's rules and test strings).
   - Taking a ref down changes public content, so it needs the owner's yes. The ref stays up until they answer, and the question is in STILL-TO-DO-1221.md (OWN-BACKUP) and the report.
   - One `git ls-remote` at 09:50 failed with "Your repository is disabled" (HTTP 403). The API showed disabled:false, and fetch and push worked again from 09:54.
9. **Owner lists:**
   - audit-1219/owner/TEST-CHECKLIST-1221.md has 119 checks; audit-1219/owner/STILL-TO-DO-1221.md has 67 items.
   - owner-lists-1221.js drafted them (6 PR-range readers, one to-do reader, one drafter). The main session then reviewed and corrected them: it added the five packages merged after drafting and fixed stale dependencies and owner items.
10. **The owner kept the public audit backup (10:25).**
    - Asked "did we push the handoff docs". All 47 handoff notes were in ba2186f6b (09:44), but BG-DD, MA-3 and NM-S2 changed afterwards. Offered a refresh without INCIDENT-1220.md and guard-dev; the owner chose "Push as is".
    - Pushed 973a873c8 as a fast-forward on top of ba2186f6b. It adds 14 changed files: the three handoff notes, DECISIONS.md, both owner lists, four PR bodies, owner-lists-1221.js and heavy.sh state.
    - A scan of the added lines found no keys, no email addresses and no host name. The owner's screenshot is not in it. Script: scratchpad refresh-audit.mjs.
    - This record was pushed in one more fast-forward.
11. **Next:**
    - install only after the owner says yes (the open question from 12-20 22:55 still stands);
    - a full test run on build (INT-1228) is advised, and it is on the to-do list.
