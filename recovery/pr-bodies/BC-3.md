# BC-3: input, windows and clipboard for the Bot's computer, plus image :3

Findings: BC-3-1 (note), BC-3-2, BC-3-3, BC-3-4, BC-3-5, BC-3-6, BC-3-7 (no change, documented), BC-3-8 (pinned by a test). Spec: `audit-1219/qa/fix-BC-3.md`.

## What changed and why
- The `computer` tool can hold keys (`key_down`, `key_up`, `hold_key`), press buttons (`mouse_down`, `mouse_up`), click and scroll with modifiers, drag with another button or a path (at most 20 points), zoom into a region at full detail, and ask for a small screenshot (`max_width`). A key or button never stays down after a failure or a Stop. `scroll_amount` is now an integer in the schema.
- New tool `computer_window`: list, focus, close, move, resize, maximize, minimize, launch. Argv only, run as the Bot's own user, window ids only from the last list, apps only from the box's `.desktop` files. Closing a window always asks and shows the real title.
- Clipboard: `clipboard_read` (redacted, cut at 100000 characters, taints the turn) and `clipboard_write` (text on stdin only, refused over 100000, refused in a password field like typing). Long text goes in with `clipboard_write` then `ctrl+v`.
- Image `boathouse-box-display:3` adds `xclip wmctrl x11-utils libgtk-3-bin mousepad jq ripgrep less unzip zip zathura feh`. No sudo, no setuid, no port, no GUI LibreOffice, base digest unchanged. Tag bumped everywhere it is named.
- Core file: `packages/server/src/slots.ts`, types only.

## Tests
- `input-actions.test.ts`, `windows.test.ts`, `image-bc3.test.ts` (new), plus `packages/desktop/e2e/pr/bc-3-input-windows.spec.ts`. Each fails on the base head (proof in the spec's Round 1).
- The gated Docker checks are not run here.
- Round 3: the password guard treats Shift_L/Shift_R/Control_L/Control_R like shift/ctrl (and shift+KP_Insert as a paste); held-key, modified click and scroll actions are sent as separate xdotool calls rather than one chain. Both have tests that fail without the fix (spec, Round 3).
- Round 4: a `key_down` is recorded as held before the input runs, so a call that fails after the key went down still makes the next key count as a chord (spec, Round 4).

## What the owner will notice
- Rebuild the image once after merge: `pnpm box:build`, then Update for the computer in Settings > Computer. Until then the window and clipboard tools say the image may need a rebuild.
- The Bot can now close and move windows (closing asks), start installed apps, and read the shared clipboard.
- The Bot's `computer` tool lists a few more actions; vision models also get `computer_window`.

## Round 5
- Merged origin/build 05f2bb194 (clean merge commit 0b5a43eaa).
- snapshot.golden.json regenerated: the only change is "68 more tools" to "69 more tools" in the two execute descriptions (computer_window is a new tool).
- Image :2 tests added: clipboard_write without xclip (input-actions.test.ts) and window focus, close, maximize, resize without wmctrl (windows.test.ts) both answer with the rebuild text; clipboard_read, window list and launch were already covered.
- The 3 slots.test.ts failures in test:scoped are on build's own failure list (INT-1225), not BC-3's.

## Owner steps after merge
1. Run `pnpm box:build` (builds image :3).
2. In Settings > Computer press Update for the computer (keeps files).
3. Check on the real box: a Bot types and clicks with xdotool key commands, clipboard_write then ctrl+v in mousepad, `computer_window launch mousepad`, list/focus/close, zoom. Until the rebuild the tools answer that the image may need a rebuild.

## Left for BC-4
- middle-button mouse_down/up pastes PRIMARY without the password guard;
- heldKeys and the listed-window cache are not cleared on Bot delete, box restart or turn end;
- key_up matches the exact lower-cased name (Shift_L vs shift stays held; fails closed);
- SINGLE_KEY accepts xdotool command words.

## Screenshots
None: no visible UI change.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
