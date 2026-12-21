# GP-6a: coding entry points stay quiet until coding is in use

Branch feat/gp-6a-quiet-coding (stacked on feat/gp-2-general-default; merged origin/build). Spec: audit-1219/qa/fix-GP-6a.md.

## What changed and why
- The New tab and the `/c`, `/code`, `/coding` entry show their coding rows only when coding is in use: a project is added, any session exists, or any live Bot holds the coding plugin. Before, every Bot showed them. The rule lives once in `useCodingRows` (plugins/claude-code/inUse.ts); core reaches it through `lib/codingRows.ts` (a glob of `plugins/*/inUse.ts`, like palette.ts), so no coding plugin name sits in core.
- New `lib/botPlugins.ts` `botHas(agent, id, whenUnset)` replaces the two ad hoc computer checks.
- Cmd-K always has "Start a coding session…" (`cc-start`, first row of the claude-code palette); it opens the start box on the open Bot like Cmd-Shift-C. Cmd-T, Cmd-N, Cmd-Shift-C and the Coding pane are unchanged.
- `AppRow.optIn` (protocol) is set by `apps.ts row()` from the manifest, for GP-6b's onboarding filter.

## Findings
1-5, 7 (spec ids); 6 pinned by test; 8 handled in the fixture (see below); 9: palette labels are plain English, no locale key added.

## Tests
- Unit: botPlugins.test.ts, codingInUse.test.ts (triggers, 10 s cache), ccPalette.test.ts (cc-start), openBox.test.ts (quiet state), server plugins/optin.test.ts (optIn on rows).
- E2E: e2e/pr/feat-gp-6a-quiet-coding.spec.ts.
- Fails-without-fix proofs and commands: spec "Round 1".

## Round 2 (review 1 fixes)
- Cmd-K: the row `Start a coding session…` ranks first for its own title (it already scored 80 by prefix; the earlier failure was the spec racing the async plugin rows, and then the ⌘K close handing focus to the message box). The spec now types, waits for the row, asserts it is first, then presses Enter.
- `startIn` (claude-code palette.ts) asks for the coding box 150 ms after the palette closes, so the close no longer steals focus from the start box. Proof: before this, the spec failed at the focus assertion at small-dark (run at a3048cd05 + spec fixes); after it, 4 of 4 pass at small-dark and large-light.
- The e2e fixture seeds `claude-code` on every Bot (instead of `markCodingInUse` calls). Decision: all other specs run in the "coding in use" state, so none of them exercises the quiet state; the new spec is the only guard and it strips the plugin first.
- After shots (900x600 small-dark and 1600x1000 large-light): audit-1219/prs/shots/GP-6a/quiet-newtab-*.png (quiet New tab) and cmdk-row-*.png (Cmd-K with the row first). Written by the spec when GP6A_SHOTS is set.

## Round 3 (review 2 fixes)
- The 900x600 shots were taken in Split, where the chat drawer sits over the Stage, so the New tab page looked clipped. That was the capture, not a layout bug: the spec's `shot()` now switches to Full (Cmd-O) at narrow widths, shoots, and restores Split. quiet-newtab-small-dark.png now shows the whole page with no coding row.
- New shots for the in-use state (test 2): inuse-newtab-project-{small-dark,large-light}.png (project added, "Start coding session" present) and inuse-newtab-bot-{small-dark,large-light}.png (Bot holding the coding plugin).
- The floating Bot avatar at the right edge in small-dark shots is the collapsed chat edge tab of Full layout; it overlaps the "Stop" labels of Local servers rows. Pre-existing Stage layout, not this package; recorded for the owner.
- Spec still passes: 4 of 4 at small-dark and large-light.

## Round 4 (review 3 fix)
- The New tab page (`.ntp`, stage.css) now has 52px side padding so the Bot edge tab no longer covers the Local servers "Stop" labels at 900px. The e2e spec asserts no row overlaps the edge tab (fails on the old CSS, passes now). All eight after shots re-taken.

## Behaviour the owner will notice
A fresh install (general Bot, no project, no session) has no "Start coding session" on the New tab and `/c` is a search; Cmd-K "Start a coding session…" and Cmd-Shift-C still work. Existing Bots that hold claude-code keep the rows.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
