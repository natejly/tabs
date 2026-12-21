# TAB design: next-line Tab completion for Tabs (2026-12-20)

You are a workflow agent: do this task yourself with your own tools. Any Delegation section in a CLAUDE.md is for the main session only. Follow P/audit-1219/recovery/briefs/RULES.md exactly. P = /Users/natejly/Desktop/personal-agent.

## Read first
- P/audit-1219/design/tab-1220/1-today.md (the code audit) and P/audit-1219/design/tab-1220/2-research.md (research).
- P/app/CLAUDE.md and P/app/docs/ui/REFERENCE.md. The repo rules:
  - plugins first;
  - no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts (a needed hook goes in its own commit);
  - shortcuts go in appChords.ts;
  - selects for known option sets;
  - say "Dev mode".
- P/audit-1219/DECISIONS.md (the owner's standing calls: model agnostic, native Mac look, general purpose by default) and P/audit-1219/design/general-purpose.md (coding things stay in coding places).

**The owner's request (verbatim):** "can we also add the tab auto complete function for like the next line please".

## Main-session calls the design must follow (challenge one only with evidence)
1. **What it is.** Faded ghost text that predicts the rest of the current line, and the next line or lines when that is likely.
   - Tab accepts all of it. Esc dismisses it.
   - Accepting one word uses the platform's usual key (⌘→ on the Mac). Choose the key with the research.
   - Tab keeps its old job whenever no suggestion is showing.
   - Ghost text never appears while an IME composition, a picker or a selection is active.
2. **Where it goes in release 1:**
   - the editable CodeMirror editors (code and markdown);
   - the Bot chat composer and the coding-tab composer.

   Terminal tabs come next: suggestions from shell history first, with no model call, accepted with →, never Tab, which stays the shell's own completion. Then model suggestions, as an option.
3. **Model agnostic.**
   - A "Completion model" select lists every configured model, with a recommended fast default.
   - It works with hosted and local models: Ollama, OpenAI-compatible endpoints and llama.cpp.
   - It uses fill-in-the-middle wherever the endpoint supports it, and a prompted completion otherwise.
   - Completions are one-shot requests with no tools, outside the agent loop, so they never act.
   - No test names a provider or a model.
4. **Fast and cheap.**
   - Requests are debounced. A keystroke cancels the request in flight.
   - A suggestion is reused while the typed text matches its start.
   - Context is small, and output tokens are capped.
   - Each surface has an on/off switch, and there is a daily spend cap that pauses completions and says so.
   - Set the latency targets from the research.
5. **Privacy.**
   - Never send password, token or secret fields.
   - Never send files matching the existing secret and exclusion rules (.env, keys and similar).
   - Never send untrusted web content as context.
   - Settings says plainly which provider receives the text.
6. **Defaults.**
   - On for the editors, and on for the composer.
   - The terminal starts with history suggestions only.
   - Recommend the default completion model, and what happens when none is configured (for example, completions stay off and show a one-line hint).
7. **Look.** Native Mac: ghost text in the secondary label colour, with no layout shift, and readable by VoiceOver. Follow REFERENCE.md.

## Write P/audit-1219/design/tab-complete.md
It covers:
- the request and the reading above;
- the UX spec, per surface: keys, triggers, states and accessibility;
- the architecture: a server plugin with its route, the desktop pieces, the provider strategies, caching and cancelling, and spend;
- settings;
- privacy;
- the test plan.

  All tests run on fakes: a fake completion endpoint with deterministic output and a fake clock. Include:
  - latency tests on fakes;
  - Tab-conflict tests for every surface;
  - one e2e spec per release-1 surface, under packages/desktop/e2e/pr/.

  Real model checks are manual QA lines only.
- **packages** TAB-1 to TAB-n. Each package gives:
  - findings to confirm;
  - the required change;
  - tests;
  - what blocks in review;
  - depends on;
  - files touched;
  - worktree tab-<n>, branch feat/tab-<n>-<slug>, and spec qa/fix-TAB-<n>.md.

  Keep the packages small enough to review. Generic hooks come first, in their own package.
- **overlap** with the packages in flight, named in 1-today.md, with an order that avoids conflicts.
- **owner decisions**, each with a recommendation. Keep them few: only what changes the product.

## Return the structured result
designPath, summary, packages (id, title, dependsOn, worktree, branch) and ownerDecisions.
