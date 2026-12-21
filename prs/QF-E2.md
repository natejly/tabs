## QF-E2: plugins core hardening (findings plugins-core-01 to 12, V1, sec-4-06, sec-4-07)

### What changed and why
- **Scope guard (plugins-core-01, V1).** The lists of settings and agent keys a plugin may not write now come from one place, `protocol/src/ownerKeys.ts`, which the HTTP layer also uses, so they cannot drift. The guard now also covers `settings.setHalted`, `agents.setMode`, `agents.grantTool`, `agents.create`, nested `loop.*` and `assistant.danger/decide`, and assigning the kernel hooks `lockedOn` and `onChange`. The patch is copied once before the check so a getter cannot fool it. Built-in kernel writers use `rawCtx`.
- **Off plugins (02, 05, 06, 07).** A plugin switched off in Apps runs no jobs and its MCP sessions (any transport, including a package's servers) are closed. A provider on an off plugin says its plugin is turned off. The "On for new Bots" badge matches what a new Bot gets. Always-on plugins cannot be switched off over the API and a stale entry does not show them as off in Apps.
- **Scrub hooks (04).** If a plugin's `scrubToolResult` throws, the tool result is withheld instead of passed on unchecked.
- **Desktop plugin host (08).** A throwing hook no longer loses stops or blocks the other plugins.
- **Docs and dead code (09, 10, 11, 12).** PLUGINS.md and ARCHITECTURE.md corrected; `addFactory` removed; the renderer fallback module list is complete and a test fails when one is missing.
- **Simulator panel (sec-4-06, sec-4-07).** A Bot's read-only `device_list` never installs helpers on a remote Mac (only the owner's own panel does). Paired-phone taps and typing are audited (kind and size, never the text) and limited to 120 a minute per device. The manifest declares its `device_sources` collection.
- Plugin-core-03 was already fixed on build.

### Tests
See audit-1219/qa/fix-QF-E2.md (round 1) for each test and the proof that it fails without the fix. Round 2 merged origin/build (68a506a21: QF-E1, QF-D1, QF-G, QF-B, QF-L, I18N) with no conflicts; http.ts differs from build only by the shared owner-key lists. Typecheck passes; the server failures left match build's own failures (details in the spec, Round 2).

### What the owner will notice
- A Bot with the Simulator plugin can no longer cause installs on a remote Mac. The panel installs them when the owner opens the source.
- A paired phone hammering the simulator gets "Too many taps" after 120 a minute.
- Always-on apps cannot be switched off (the toggle was already hidden).
- A package app shows "On for new Bots" once switched on app-wide.

No UI layout change, so no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
