# General-purpose default: audit of today (2026-12-20)

P = /Users/natejly/Desktop/personal-agent. CODE = P/wt.noindex/int-base-1220, which is origin/build f1961cda9, the last merged state.
- CODE is read only. Never edit, build, test or run anything in it, and never switch its branch.
- Also read the in-flight work on the same ground:
  - P/wt.noindex/ma-1 (MA-1: a first chat works with any connected route);
  - P/audit-1219/design/model-agnostic.md;
  - P/audit-1219/DECISIONS.md.

The owner wrote on 2026-12-20, typos fixed: "also by default this should be a general purpose agent put pr's only in coding tabs plz".

Answer every point with evidence, giving file:line in CODE for each claim.

1. **What a new owner gets by default:**
   - the onboarding steps;
   - the first Bot or Bots created, with their names, persona and system prompt (prompt.ts and any Bot templates or presets);
   - the default model;
   - the tools and plugins each default Bot gets;
   - whether a folder or repo is asked for;
   - what opens on first launch, on ⌘T and on ⌘N > new.
2. **What a "coding tab" is:**
   - its type and data model, and how it is created;
   - how it relates to Claude Code and Codex sessions, worktrees and projects;
   - how a Bot chat, a browser tab and a terminal tab differ from it.

   Name every tab kind in the code.
3. **Every pull-request surface.** This is anything that shows, creates, reviews, merges or links a pull request, a branch, a diff, git status, checks or CI, worktrees, or GitHub. Cover:
   - the UI: headers, chips, panels, Stage tabs, cards in the chat, menus, palette commands, notifications, settings, and the iOS app if it shows them;
   - the agent side: tools offered, prompt text, slash commands, skills.

   For each surface give file:line, where it shows today (Bot chat, coding tab, browser tab, everywhere) and what gates it today (nothing, a repo, a project, a setting).
4. **Coding-only behaviour that leaks into general chats beyond PRs.** Examples: coding-flavoured prompt text, a default working folder, git tools offered to every Bot.
5. **The existing generic hooks a gate could use:** plugin hooks, surface or tab-kind context, ToolDef filters. The repo rule is plugins first, with no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts, and the change must follow it.

Write the report with the Write tool to P/audit-1219/design/gp-1220/1-today.md. Then return the structured result.
