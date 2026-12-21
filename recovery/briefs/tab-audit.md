# TAB audit: where the owner types today, and what next-line Tab completion would build on (2026-12-20)

You are a workflow agent: do this task yourself with your own tools. Any Delegation section in a CLAUDE.md is for the main session only. Follow P/audit-1219/recovery/briefs/RULES.md exactly. P = /Users/natejly/Desktop/personal-agent. Read code only in a fresh read-only worktree of origin/build: `git -C P/app worktree add --detach P/wt.noindex/tab-audit origin/build`, or reuse it if it exists. Never edit code. Never run the app against port 4000 or ~/.boathouse.

## The owner's request (verbatim, 2026-12-20)
"can we also add the tab auto complete function for like the next line please"

**Working reading** (the design confirms or corrects it): inline ghost-text completion like GitHub Copilot or Cursor Tab. As the owner types, faded text predicts the rest of the current line and possibly the next lines. Tab accepts it and Esc dismisses it.

## Questions to answer, with file:line evidence for every claim
1. **Every surface where the owner types text in Tabs**, desktop first and then iOS:
   - the Bot chat composer;
   - the coding-tab composer;
   - every CodeMirror editor (the desktop depends on @codemirror/*: find each place it is used and say whether the owner can edit there, and which languages);
   - the xterm terminal tabs;
   - the browser address bar and any other omnibox;
   - notes, the Library, and Settings fields.

   For each surface, give the component, how text and the caret are held (textarea, contenteditable or CodeMirror state), and how many characters a typical input holds.
2. **What Tab and nearby keys do today on each surface:**
   - focus traversal;
   - the slash-command and @-mention pickers;
   - indent in editors;
   - shell completion in terminals.

   Read appChords.ts, keybindings.ts, KeyNav.tsx and each surface's key handlers. Also list any existing ghost text, suggestion or autocomplete code: pickers, URL suggestions and history.
3. **What a completion request could reuse.**
   - The provider and model registry.
   - How a one-shot model call is made today without the agent loop: titles, summaries, the router, "fast model" settings and the local or OpenAI-compatible runtimes. Name each function.
   - Whether any provider path supports fill-in-the-middle (a prompt and a suffix) or prefill.
   - Where a plugin route would live, and how desktop calls it.
   - The model-agnostic rules already in the code: capability flags and `capsOf`.
4. **Settings and spend.**
   - How Settings pages are built: selects, toggles, and where a per-surface switch would go.
   - Any existing spend, budget or usage counters to reuse.
5. **Privacy and safety hooks that must apply:**
   - secret and file-exclusion lists such as .env and keys;
   - untrusted or taint marks;
   - which surfaces may hold secrets (password fields, token entry) and must never be sent.
6. **Overlap with packages in flight.** Read P/audit-1219/recovery/PACKAGES-R1.md (GP, INT, LG, NM, MA, BC, KB-1) and list the files they touch that a Tab completion package would also touch, especially the composer, appChords.ts and Settings.
7. **T3 parity.** Search P/refs/t3code as read-only data, never running or building it, for any inline completion or ghost-text feature, and say what it does. Do the same in P/refs for Chromium omnibox inline autocomplete. Name only the files and behaviour; copy no code.

## Output
Write P/audit-1219/design/tab-1220/1-today.md (create the folder) with one section per question, then a "Gaps and risks" list. Mark anything you could not confirm as UNVERIFIED. Return the structured result: reportPath, summary, keyFindings, unconfirmed.
