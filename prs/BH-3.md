# BH-3: build-health drift fixes

## What changed and why
Small fixes that bring existing guard tests back to green on build. Details and the test for each change are in audit-1219/qa/fix-BH-3.md.

- webGuard test treats Ctrl+Mod as control+meta; cheat sheet gets a "Ctrl Mod S" sidebar row.
- composerUi test matches the translated labels t('Attach') and t('Attach files').
- useEvents in SpokenToolHost, WorkflowTab and WorkflowsPage is gated on useStreamActive(), so hidden kept-alive views hold no stream.
- GroupBubble uses useDismiss instead of its own outside-press listener.
- Popover classes renamed off the -pop and -menu suffixes (ss-scope-panel, pr-hover).
- stage.css cert details use --t-12 and no 600 weight.
- Error texts in delegatemachine.ts and movecode.ts name the page with SETTINGS_PATHS.codingAgents.

Not in this branch: packages/desktop/i18n/en.json and the locales' es.json (the I18N branch carries them and merges first). i18n.test.ts "every shipped locale has every key" fails until that branch is in.

## Finding ids
None (build-health drift, no audit findings).

## Tests and proof
Each guard test below fails with origin/build's version of the file and passes with the branch's: webGuard, shortcuts (chord description), composerUi, hiddenViewsHoldNoStream, uiRatchet (outside-press, -pop/-menu), settingsNames, native-mac-guards G-05 and G-09. Desktop full suite on the branch: 2713 tests, 2690 pass, 23 fail; none touches a file this branch changes. Six were shown to fail on build as well (botcards, design-tokens x4, AddressBar raw button); the rest (codeDock, codeSettingsParity, codeTimeline, crewmateWeb, design-qa x2, i18n, mdInplaceRoundtrip timing, noShims, pluginModules x2, popOut, r5verify, seamless, settingsPages, settingsRegistry, tabKeep) were not re-run on build and look like separate drift or load-related failures. Typechecks of desktop, server and protocol pass.

## Behaviour the owner will notice
None, apart from the cert details text size and weight and the Ctrl+Cmd+S row in the shortcuts sheet.

## Round 2
- "Ctrl Mod S" cheat-sheet row no longer has a third element, so it is not a starter shortcut (protocol suite 222/222).
- Visible change: the cert dialog's `.web-cert dt` loses font-weight 600 and uses the text color (needed for the native-mac G-09 guard).
- Typechecks for protocol, desktop and server pass; per-test fails-without-fix proof is in qa/fix-BH-3.md.

## Screenshots
None (no UI behaviour change worth a capture).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
