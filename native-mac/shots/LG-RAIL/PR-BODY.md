# LG-RAIL: the Bot rail with Apple glass styling, and a three-button foot

## What changed and why

The owner asked for the classic narrow Bot rail with Apple glass styling instead of the Messages-style rows (DECISIONS.md, "Rail and tabs (owner, 2026-12-20)"), and, at about 21:05, for a foot with only Settings, Library and plus (LGR-7).

- **Rail (LGR-1 to LGR-6).** With Liquid Glass on, the left side is the narrow Bot rail again: each Bot's own icon, no names, previews or times; `Tile` always renders `rail-tile` inside `Tip`. New glass CSS in `liquid-sidebar.css` (native vibrancy edge to edge, glass round buttons with rim and sheen, the selected Bot as a tinted rounded-square plate, no backdrop-filter). Dead row code removed (`railTime.ts`, `rail-row*` CSS, `--g-sidebar-w` tokens). Reduce Transparency and Increase Contrast cover the tiles.
- **Foot (LGR-7).** The foot is exactly + (New Bot), Library and Settings, in glass and classic, 44 px each. The Search tile, the Pull requests, Issues and Usage links, the Update tile, the `rail-nav` plugin slot, the More tile and the overflow code (`lib/railFoot.ts`) are gone, as are `lib/railFooter.ts`, the Settings > Appearance "Sidebar links" row and the "Hide link" menu (the old `boathouse.railFooterHidden` key is ignored). On a short window the Bot list scrolls above the three buttons.
- **Where each removed item went.**
  - Search: File > Open… (Cmd+K) is the existing menu-bar item for the omnibox.
  - Pull requests and Issues: coding tabs only (GP-5's door; **merge after GP-5**).
  - Usage: the first section of Settings > Models ("Open usage").
  - Update: a badge dot on the Settings button and an Update banner at the top of Settings while an update is ready; Tabs > Check for Updates… and Help > Check for Updates… start a check and open the same Update dialog (it now says "Everything is up to date." when nothing is pending).
  - Waiting for you: Window > Waiting for You and the palette command open the list (a dialog from the waiting plugin's `shell` host); Bot tiles keep their counts and the Dock badge keeps the total.
  - A plugin that registers `rail-nav` gets a Dev mode console warning naming it; docs/PLUGINS.md says the slot is retired.
- Also: `hp-pop` renamed `hp-panel` (uiRatchet), the load notice is a rail-sized status tile (round 3).

Finding ids: LGR-1 to LGR-7. Spec: `audit-1219/qa/fix-LG-RAIL.md` (Rounds 1 to 5).

## Tests

- `src/test/railFoot3.test.ts` (7), `src/test/sidebar-glass-rail.test.ts` (updated), `src/test/railWidth.test.ts`, protocol `settings-registry.test.ts` (counts 355 and 287), `e2e/pr/feat-lg-rail-foot.spec.ts` (3), `feat-lg-rail.spec.ts` (6), `feat-lg-rail-variants.spec.ts` (8), `fix-rail-nav.spec.ts` (5). The waiting specs open the list through the palette (`e2e/waiting.ts`).
- Proof: with the previous round's versions of Sidebar.tsx, pluginHost.ts, Settings.tsx, main/index.ts, the waiting plugin files and context.tsx checked out, `railFoot3.test.ts` fails as a file and two sidebar-glass-rail tests fail.
- Typecheck (desktop, protocol) exit 0; `pnpm test:scoped --no-e2e` exit 0. Five guard tests (4px grid, durations, composer, chat status, AddressBar raw button) fail on code that is identical on origin/build.
- Not baselined: e2e failures in Library New folder (r4), routine suggestion and Cmd+Shift+N (r6), routines and the Details empty state (routines-waiting-r3); none touches the foot.

## Behaviour the owner will notice

- The foot has three buttons in both modes: + New Bot, Library, Settings. No Search, links, Update or More; Settings carries a dot while an update is ready.
- Check for Updates… opens the in-app Update dialog instead of a native alert.
- The Waiting for you bell is gone from the rail; open it from Window > Waiting for You, the palette, or a Bot tile's count.
- With glass off the classic rail's load notice is a tile (round 3), and the foot changed as above; otherwise unchanged.

## Screenshots (Playwright, test window only)

`audit-1219/native-mac/shots/LG-RAIL/after-r5`: `foot-glass-short-rail.png` and `foot-solid-short-rail.png` (short-window crop: Bot list scrolling above the three buttons), minimum, short-wide and large windows in glass and solid, and `variants/` (glass-light, Increase Contrast, Reduce Transparency, solid-dark at 760x480 and 900x520 with the notice on). Earlier rounds: `before`, `after-r2*`, `after-r3`, `after-r4` (r4's solid-dark and Reduce Transparency variants were mislabelled; use `after-r5/variants`). Not retaken with the native capture tool.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
