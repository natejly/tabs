# Native-Mac audit, lens: controls and shared primitives

Base: origin/build, worktree `wt.noindex/nm-shots`. In this file `R/` means `packages/desktop/src/renderer/src/`. Counts come from `git grep` over the whole desktop package, not samples.

REFERENCE-HIG.md did not exist when this was written, so no numbers come from it. macOS 26 control metrics here are marked "verify": Apple's WWDC25 session 310 (Build an AppKit app with the new design) says Tahoe adds an extra large size, makes mini, small and medium slightly larger, and gives large and extra large a capsule shape. `NSView.prefersCompactControlSizeMetrics` restores the macOS 15 sizes. Exact points were not found in text sources, so measure them in a Tahoe app before fixing.

Not covered here, because other lenses own them: menu bar, window chrome, fonts and sidebar.

## Summary

| ID | Title | Severity | Effort |
|---|---|---|---|
| C-01 | Accent colour is near-white or near-black ink, not the system accent | high | M |
| C-02 | Focus ring is a grey or indigo 2px outline, and text fields have none | high | M |
| C-03 | Scrollbars are hidden app-wide | high | S |
| C-04 | Pointer cursor on 187 clickable things | high | M |
| C-05 | Push buttons are 32px web buttons with the wrong default style | high | M |
| C-06 | Native `<select>` skinned as web fields (100 in 36 files) | high | M |
| C-07 | Switch is a 32x20 pill with a grey thumb | high | S |
| C-08 | Checkboxes and radios are 16px, ink-filled, with an SVG check | medium | S |
| C-09 | Text and search fields are 32px web inputs | high | M |
| C-10 | Segmented controls are the web "track" with a bordered pill | medium | S |
| C-11 | No inactive-window state for selected or accent controls | high | M |
| C-12 | Tooltips are custom (400 ms, bordered, shadowed) plus 136 native `title` attributes | medium | M |
| C-13 | Menus and popovers are custom DOM panels, 70 call sites and 16 `-pop` or `-menu` classes | high | L |
| C-14 | Confirms are in-page modals, not sheets | medium | M |
| C-15 | Dialog buttons: no default-button Return, no Cmd-. cancel, destructive default | medium | S |
| C-16 | Sliders, the 2 `input[type=range]` | low | S |
| C-17 | Steppers: `type=number` inputs have none | low | S |
| C-18 | Progress: the spinner is a ring, bars are thick pills | medium | S |
| C-19 | Disclosure triangles: 21 `<details>`, chevron rotate, no native triangle | low | S |
| C-20 | Badges and chips: bordered rounded rectangles | low | S |
| C-21 | Disabled state is opacity 0.45 and `not-allowed` cursor | medium | S |
| C-22 | Control sizes: only md 32 and sm 26 or 28, no mini, small or large scale | medium | M |
| C-23 | Tab-order policy: every button is a Tab stop | medium | M |
| C-24 | Text selection and drag: UI chrome is selectable | medium | S |
| C-25 | Press and hover motion: translateY, scale and colour transitions on buttons | low | S |
| C-26 | 222 raw `<button>` in 112 files bypass `Button` | medium | L |
| C-27 | HTTP sign-in sheet is a bare HTML page | low | S |
| C-28 | Native message boxes: default button choices | low | S |

## Findings

### C-01 Accent colour is near-white or near-black ink, not the system accent
- Evidence: `R/styles.css:43` `--accent: #ececec; /* near-white ink: primary buttons, checked controls...`. `R/styles.css:146` `--accent: #1a1a22`. `R/styles.css:51` `--info: #8d97ff` (focus ring), `R/styles.css:47` `--accent-soft: rgba(255,255,255,.07)` for selected rows. The system accent reaches the renderer only as `--glass-sys-accent` (`R/main.tsx:45`, `main/accent.ts`), and only for Liquid Glass accent bubbles and the selected sidebar row (`R/ui/glass.css:11`). With glass off, no control uses it. Consumers of `--accent` for fills: `.ui-btn.primary` (`R/ui/primitives.css:41`), `.ui-check`/`.ui-track` checked (`primitives.css:150`), `.btn.primary` (`styles.css:333`), `input[type=checkbox]:checked` (`styles.css:391`), `.progress-bar` (`styles.css:453`), `.ui-tab` underline (`primitives.css:128`), `input[type=range]` accent-color (`styles.css:395`).
- Native target: every first-party control takes the user's accent: default push button fill, checked checkbox and radio, switch on, slider fill, focus ring, selected list rows (while the window is key), progress bar. Source: HIG Color, "Accent colors"; Electron `systemPreferences.getAccentColor()` and the `accent-color-changed` event.
- Fix: add `--sys-accent` and `--sys-on-accent` always, not only under `html.glass`, fed by `desktop:glassAccent` (already sent from main). Redefine `--accent` and `--accent-fg` from them on macOS, keeping the ink colour as the fallback for graphite and non-Mac. Keep the 4.5:1 darkening that `glassAccent` already applies. Files: `R/main.tsx`, `R/styles.css` (token block), `R/ui/primitives.css`, `shared/glassAccent.ts` (reuse). Update the "Colour is for the ring" comment and the `design-tokens` test. Owner decision needed: ink buttons were a deliberate Boathouse choice (DECISIONS G1); this row overrides it for macOS.
- Severity: high. Effort: M.

### C-02 Focus ring is a grey or indigo 2px outline, and text fields have none
- Evidence: `R/styles.css:213` `:focus-visible { outline: 2px solid var(--text-2); outline-offset: 2px; ... }`. `R/styles.css:366-368` `input:focus-visible, select:focus-visible, textarea:focus-visible ... { outline: none; border-color: var(--text-2); box-shadow: none; }`. `R/ui/primitives.css:20-26` uses `--ui-focus: var(--info)` (indigo) with `outline-offset: 2px` or `-1px`. Pattern totals across the renderer: 97 `outline: 2px solid` declarations in 26 files, 55 `outline: none` or `outline: 0` in 17 files, 49 `box-shadow: 0 0 0 Npx` in CSS. So there are three focus looks: grey, indigo, and border-only.
- Native target: a 3px accent-coloured halo at about 50 to 60% alpha, hugging the control (offset 0, radius = control radius + 0). Text fields show it on mouse focus too. It is drawn for keyboard focus on buttons and for click or Tab on fields. Source: HIG Focus and selection; `outline-style: auto` in Chromium draws the platform ring.
- Fix: one token `--focus-ring: 0 0 0 3px color-mix(in srgb, var(--sys-accent) 55%, transparent)` or `outline: auto 3px` with `outline-color: color-mix(...)`, applied once in `styles.css` and `primitives.css`. Remove the indigo and grey variants and the `outline: none` replacements (55 sites; the uiRatchet test should forbid new ones). Rows and list items draw it inset. Files: `R/styles.css`, `R/ui/primitives.css`, `R/ui/glass.css:84`, plus the 26 files with local outlines. Needs a visual pass in light, dark and glass.
- Severity: high. Effort: M.

### C-03 Scrollbars are hidden app-wide
- Evidence: `R/styles.css:215-216` `* { scrollbar-width: none; } ::-webkit-scrollbar { display: none; width: 0; height: 0; }`. Only `.codeblock pre` re-enables a thin bar (`styles.css:928`). `--scroll-thumb` tokens exist (`styles.css:67,174`) but nothing uses them.
- Native target: macOS overlay scrollbars: a thin rounded thumb that appears while scrolling, widens on hover over the edge, and turns permanent with a mouse attached ("Show scroll bars: Automatically" in System Settings). Chromium on macOS draws these natively when `scrollbar-*` is left alone. With no thumb, long lists give no position cue, which is a clear sign of a web app.
- Fix: delete the two global rules and the per-element `scrollbar-width: none`s that were meant to hide rails; keep `display:none` only for tab strips that scroll horizontally on purpose (`browserstrip.css:3-4`, `toprail.css:36-40`, `rail-sites.css:17-18`, `styles.css:545-546`). Check that panes with `overflow:auto` get `scrollbar-gutter: auto` so layouts do not jump. Files: `R/styles.css`, listed css. `color-scheme` is already set per theme, so the native bar follows dark and light.
- Severity: high. Effort: S.

### C-04 Pointer cursor on 187 clickable things
- Evidence: `cursor: pointer` x187 in 25 CSS files, 103 of them in `R/styles.css` (others: `widgets/widgets.css` 13, `components/stage.css` 12, `plugins/claude-code/tab/tab.css` 7, `components/browserstrip.css` 6, `plugins/genui/genui.css` 4, `components/workitem.css` 4, `components/onboarding/firstrun.css` 4). `R/styles.css:209` `button { cursor: pointer; }` makes every button a pointing hand. `not-allowed` appears 8 times in 2 files.
- Native target: buttons, switches, segmented controls, list rows, and sidebar items all keep the arrow cursor on macOS. The pointing hand is used only for links (text links, Safari-style) and a few Finder-like affordances. `not-allowed` is a drag-refuse cursor, never a disabled-button cursor. Source: HIG Pointing devices; NSCursor docs.
- Fix: remove `button { cursor: pointer }` and the 187 declarations except on `a[href]` and `.link`; use `cursor: default` on `html` and keep `text` on fields, `col-resize` and `row-resize` on splitters, `grab` only for draggable canvases. Add a `cursor-pointer` lint to uiRatchet. Files: all 25 CSS files above.
- Severity: high. Effort: M (mechanical).

### C-05 Push buttons are 32px web buttons with the wrong default style
- Evidence: `R/ui/primitives.css:29` `.ui-btn { height: 32px; padding: 0 var(--s-3); border-radius: var(--radius-sm) ... font-weight: 500 }`; `.ui-btn.primary` (`:41`) is ink fill; `.ui-btn.secondary` (`:40`) has `border: 1px solid var(--border-strong)`; `.ui-btn.ghost` is flat (`:39`). Legacy `.btn` (`R/styles.css:323-348`) is the same with `border: 1px solid var(--control-border)`, `translateY(.5px)` on active, and a CSS spinner. `Button` has two sizes, `md` 32 and `sm` 28 (`R/ui/Button.tsx`), legacy `.btn.sm` 26. Used 1,241 times as `<Button>` and 24 times as `className="btn"`.
- Native target: a regular push button is a rounded rect with a soft gradient-free fill in light and a lighter-grey fill in dark, no hard border, a subtle 1px shadow in light, 13px system text at weight 400 (not 500), centred. The default button is filled with the accent and white text, activated by Return; in an inactive window it turns grey. macOS 26: the regular size is taller and capsule shaped (verify the points). Source: HIG Buttons; AppKit `NSButton.BezelStyle.push`, `keyEquivalent = "\r"`; WWDC25 310.
- Fix: rework the `.ui-btn` skin: secondary = fill `color-mix(text 6%)` plus a 0.5px inner line instead of a 1px border, weight 400, `.primary` = accent fill (C-01) with white text and `:disabled`/inactive grey, no `transform` or colour fade on press (instant darken), no outline unless keyboard focus (C-02). Add `variant="default"` semantics: the dialog's primary is activated by Return (C-15). Drop `translateY` from `.btn:active`. Fold the 24 `.btn` users into `Button`. Files: `R/ui/primitives.css`, `R/ui/Button.tsx`, `R/styles.css:323-348`.
- Severity: high. Effort: M.

### C-06 Native `<select>` skinned as web fields (100 in 36 files)
- Evidence: 100 `<select` in 36 files; the largest: `R/components/BotEditor.tsx` (11), `R/pages/SettingsAdvanced.tsx` (4), `R/pages/SettingsSafety.tsx` (3), `R/pages/SettingsContext.tsx` (3), `R/pages/Settings.tsx` (3), `R/components/TranscriberFields.tsx` (2), `R/components/apps/AddMcpDialog.tsx` (2), `R/plugins/backup/BackupView.tsx` (2). `R/styles.css:359-363` `select, .select { appearance: none; padding-right: 32px; background-image: linear-gradient(45deg ...)` paints a CSS triangle chevron on a 32px bordered field. The primitives (`R/ui/Select.tsx`) instead open a custom `Popover` listbox from a `<button>`: 151 `<Select>` or `<Combobox>` uses.
- Native target: a pop-up button (NSPopUpButton): a push-button-sized control with an up-down chevron pair at the right, and the list is a real NSMenu with a check mark on the current item that opens over the control with the current item aligned. A native `<select>` in Chromium on macOS gives that real menu. `appearance: none` forces the page to paint the box, but Chromium still opens the native popup. Source: HIG Pop-up buttons; Electron docs on `<select>` in Chromium.
- Fix: choose one: (a) un-skin `<select>` so Chromium draws the native pop-up button (`appearance: auto`, `font: -apple-system-body`, height 22 or Tahoe regular) and use it for the 2 to 8 option case, keeping `Combobox` for long searchable lists; or (b) keep the custom `Select` but replace the listbox with `Menu.popup()` through an IPC `desktop:popupMenu` that returns the picked id, so the list is a real menu. Option (a) is cheaper and gives type-to-select for free. Then make `<Select>` render a native `<select>` for non-searchable lists and migrate the 100 raw selects to it. Files: `R/styles.css:359-363`, `R/ui/Select.tsx`, the 36 files.
- Severity: high. Effort: M for (a), L for (b).

### C-07 Switch is a 32x20 pill with a grey thumb
- Evidence: `R/ui/primitives.css:146-147` `.ui-track { width: 32px; height: 20px; ... background: var(--ui-sel) } .ui-track i { width: 14px; height: 14px; background: var(--text-2) }`, checked: `background: var(--accent)` (ink) with the thumb `var(--accent-fg)`. 97 `<Switch>` uses. Transition 120ms colour plus translate (`primitives.css:147,153`).
- Native target: NSSwitch: a capsule track (38x22 on macOS 15; wider and taller with a larger white pill thumb on macOS 26, verify), the thumb is always white with a soft shadow, the on colour is the accent (green only on iOS), off is a grey fill with a thin border, and the thumb stretches slightly while pressed. In an inactive window the on colour goes grey. Source: HIG Toggles; `NSSwitch`.
- Fix: restyle `.ui-track`: off `color-mix(text 15%)` fill, thumb white (`#fff`) with `box-shadow: 0 1px 2px rgb(0 0 0 / .3)`, on = `--sys-accent` (C-01), thumb width grows 4px on `:active`, track 38x22. Update the `ui-hit.sw` width to 38. Files: `R/ui/primitives.css`, `R/ui/Checkbox.tsx` (no change needed to the DOM).
- Severity: high. Effort: S.

### C-08 Checkboxes and radios are 16px, ink-filled, with an SVG check
- Evidence: `R/ui/primitives.css:143-145` `.ui-check { 16x16; border-radius: 4px }`, `.ui-radio` 16x16 with an 8px inner dot; checked fill is `--accent` (ink); the check is an `Icon name="check"` (`R/ui/Checkbox.tsx`). Legacy `input[type=checkbox]` in `R/styles.css:385-394` is the same with a CSS-border tick. 62 `<Checkbox>`, 6 raw `type="checkbox"` and 1 raw radio in 6 files, 3 `.check` labels.
- Native target: NSButton checkbox and radio: 14 x 14 on macOS 15 (verify Tahoe, slightly larger), corner radius about 4, white fill with a 1px grey border when off, accent fill with a white bold tick when on, a dash for mixed. The radio is a circle with a white dot. 22px row height with the label 4px from the box. Source: HIG Checkboxes, Radio buttons.
- Fix: accent fill (C-01), tick as a bold white SVG path (stroke 2), off fill is `color-mix(text 6%)` in dark and white in light, no hover border colour change, size 14 (verify), row height 22 (C-22). Files: `R/ui/primitives.css`, `R/styles.css:385-394`.
- Severity: medium. Effort: S.

### C-09 Text and search fields are 32px web inputs
- Evidence: `R/styles.css:351-370` `input... { height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--control-border); background: var(--surface) }`, `hover` raises the border to `--text-3`, `:focus-visible` swaps only the border colour (C-02). `.ui-field` the same (`R/ui/primitives.css:89`). 18 `type="search"` inputs in 17 files use the same box with a magnifier added separately; they do not use the native `-webkit-search-cancel-button` styling or `NSSearchField`'s rounded capsule with a leading magnifier and a clear button. `placeholder` is `--text-3`.
- Native target: NSTextField bezeled: 22px (macOS 15) or the Tahoe taller field, 1px inner border with a soft inset shadow in light, flat darker fill in dark, no hover border change, 13px text, placeholder at 25% label colour, accent focus halo (C-02). NSSearchField: capsule, leading magnifier, trailing clear (x) circle, placeholder "Search". Source: HIG Text fields and Search fields.
- Fix: new `.ui-field` skin with no hover border and the 22 or 28px height from C-22; add `Field type="search"` variant: capsule radius, magnifier icon, clear button shown when non-empty, Esc clears first. Replace the hand-built `input.input` search boxes in the 17 files with it. Files: `R/styles.css`, `R/ui/primitives.css`, new `R/ui/SearchField.tsx`.
- Severity: high. Effort: M.

### C-10 Segmented controls are the web "track" with a bordered pill
- Evidence: `R/ui/primitives.css:115-122` `.ui-seg { height: 32px; padding: 4px; background: var(--surface) } .ui-seg-item { height: 24px; radius 4px }`, selected `background: var(--overlay-bg); border: 1px solid var(--border-strong)`. Legacy `.seg` (`R/styles.css:398-401`) is a bordered track of 26px buttons. 40 `<Segmented>` or `<SegmentedControl>` uses, 22 `ui-seg` icons-only.
- Native target: NSSegmentedControl (rounded style): 22px (verify Tahoe) tall, selected segment is a white or accent-tinted rounded rect with a soft shadow, a hairline divider between unselected segments, text 13px weight 400 and 500 selected, arrows move between segments only when it has keyboard focus. Selected goes grey in an inactive window. Source: HIG Segmented controls.
- Fix: height 24 (or 28 Tahoe), selected = white (`light`) or `rgb(255 255 255 / .16)` (`dark`) with `0 0.5px 1px rgb(0 0 0 / .2)` and no border, 1px dividers between idle segments, weight 400. Files: `R/ui/primitives.css`, remove `.seg` in `R/styles.css`.
- Severity: medium. Effort: S.

### C-11 No inactive-window state for selected or accent controls
- Evidence: the only window-state hook is `html.blurred` (`R/styles.css:2399`, set in `R/App.tsx:83`) and it only pauses animations. No rule restyles `.ui-btn.primary`, checked boxes, switches, selected rows (`--accent-soft`), segmented or tab selection under `html.blurred`; the glass blur is dropped under `html.glass.blurred` (`R/ui/glass.css:217`) but that is a performance rule. Listed with: `git grep -n "blurred" -- R` returns 8 matches, none touching control colours.
- Native target: when the window is not key, the accent fills turn grey (default button becomes a normal push button, selected list rows go grey, checked boxes grey, switches grey), the focus ring disappears, and text stays at full contrast. This is the strongest "this is a real window" cue. Source: HIG Color ("controls use inactive appearance in background windows").
- Fix: with C-01 in place, define `--ctl-accent: var(--sys-accent)` and under `html.blurred { --ctl-accent: color-mix(in srgb, var(--text) 30%, transparent); }`; make all accent consumers read `--ctl-accent`. Hide focus rings under `html.blurred`. Files: `R/styles.css`, `R/ui/primitives.css`, `R/liquid-sidebar.css` (selected row).
- Severity: high. Effort: M.

### C-12 Tooltips are custom (400 ms, bordered, shadowed) plus 136 native `title` attributes
- Evidence: `R/ui/Tooltip.tsx:40` `delay = 400`; `R/ui/primitives.css:68` `.ui-tip { ... border: 1px solid var(--overlay-border); box-shadow: var(--overlay-shadow); ... font-weight: 500; animation: fade }`; hover cards slide 200ms (`Tooltip.tsx`). 105 `<Tip>` or `<Tooltip>` uses. The REFERENCE rule says no native `title`, but `git grep` finds 136 JSX elements with `title=` in 88 files (top: `plugins/claude-code/tab/WorkRows.tsx` 5, `components/Lists.tsx` 5, `plugins/devices/SettingsDevices.tsx` 4, `components/entries/ApprovalCardView.tsx` 4). So two tooltip styles appear.
- Native target: help tags: a plain yellowish-white (light) or dark-grey (dark) rounded rect with 11px system text, weight 400, no border or shadow beyond a hairline, appearing after about 1s of hover and staying while the pointer moves inside the control, no fade-slide. Toolbar buttons also show it. Source: HIG Offering help; `NSView.toolTip`. Native `title` tooltips in Electron render as native help tags.
- Fix: either (a) move to native `title` everywhere (the least code, and identical to AppKit) and delete the JS tooltip, or (b) restyle `.ui-tip` as a help tag (no shadow, 11px 400, 1000 ms delay, 1px hairline) and migrate the 136 `title=`s to `Tip`. The rich hover card for browser tabs (Chrome behaviour) stays. Pick (b) if the shortcut chip is wanted. Files: `R/ui/Tooltip.tsx`, `R/ui/primitives.css:60-68`, 88 files with `title=`.
- Severity: medium. Effort: M.

### C-13 Menus and popovers are custom DOM panels, 70 call sites and 16 `-pop` or `-menu` classes
- Evidence: `R/ui/Menu.tsx` renders `.ui-pop` (`R/ui/primitives.css:71`: `radius 16, padding 8, box-shadow: var(--overlay-shadow)`) and `.ui-menu-item` (32px rows, radius 8, `:73`). 70 `<ContextMenu>`, `<Menu>` or `<MenuTrigger>` uses in 48 files; right-click menus in `R/components/Sidebar.tsx` (6), `plugins/routines/RoutineCard.tsx` (3), `plugins/office/SheetEditor.tsx` (3) and 17 more files. 16 legacy classes still exist outside `ui/`: `.bar-pop .bs-menu .bt-pop .bw-pop .canvas-point-pop .cc-menu .changes-pop .ctx-pop .dock-pop .pr-pop .thread-menu .web-menu .web-pop .wi-pop` and their ratchet. Native menus exist only for the app text menu (`main/webMenu.ts:67`, `Menu.buildFromTemplate(...).popup`) and the browser page menu (`:113`).
- Native target: NSMenu: 22px rows (macOS 15; taller on 26, verify), 6px outer padding, radius 10 (26: 14), menu text 13px weight 400, accent-filled highlight with white text, disabled items dimmed, key equivalents right-aligned as symbols with a gap, a submenu chevron, check marks in a left column, type-to-select, and a real separator. They draw outside the window bounds and have the system shadow. Custom HTML menus clip at the window edge and look different even when styled well. Source: HIG Menus, Context menus, Pop-up buttons; Electron `Menu.popup`.
- Fix: add one IPC `desktop:popupMenu(items, x, y) -> id` that builds a `Menu` from the same `MenuEntry[]` (icons via `nativeImage`, `accelerator`, `checked`, `submenu`, `enabled`; `danger` ignored). Make `ContextMenu` and `MenuTrigger` call it on macOS and keep the DOM panel for Windows, Linux and the node tests. Items that embed React nodes (`MenuNode`: usage meters) stay as DOM popovers. Migrate or delete the 16 legacy classes. Files: `main/ipc.ts`, `preload`, `R/ui/Menu.tsx`, `R/ui/legacy.tsx`, plus the call sites with `node` entries. This is also the right place to hand Edit-menu actions to the app menu.
- Severity: high. Effort: L.

### C-14 Confirms are in-page modals, not sheets
- Evidence: `R/ui.tsx:223-246` `askConfirm`/`ConfirmHost` render a centred `Dialog` (`.ui-scrim` dim layer + `.ui-dialog` radius 16, padding 24, `R/ui/primitives.css:155-166`). No renderer code calls `window.confirm`, so every confirm is an in-page card. Main-process prompts do use `dialog.showMessageBox(parent, ...)` (sheets): `main/index.ts:197,210`, `main/ipc.ts:128`, `main/meetings.ts:44`, `main/pageDialogs.ts:24,47,60,80`, `main/botDownloads.ts:36`.
- Native target: an alert is a sheet that slides from the window's titlebar with the app icon, a bold message (13px), small informative text, buttons right-aligned with the default on the far right, and the dim does not cover the traffic lights. A destructive confirm is an alert with `NSAlertStyleWarning`. Source: HIG Alerts and Sheets; Electron `dialog.showMessageBox(win, ...)`.
- Fix: route `askConfirm` through `desktop:confirm` (IPC) that calls `dialog.showMessageBox(win, { type: 'warning'|'question', message: title, detail: body (plain text), buttons: [confirm, cancel], defaultId, cancelId })` when `body` is a string; keep the in-page `Dialog` for `ReactNode` bodies and non-Mac. Update tests that await `askConfirm`. Files: `R/ui.tsx`, `main/ipc.ts`, `preload`. In-page sheets for form dialogs (`Modal`) should slide from the top edge rather than fade in the centre (see the motion lens).
- Severity: medium. Effort: M.

### C-15 Dialog buttons: no default-button Return, no Cmd-. cancel, destructive default
- Evidence: `R/ui/Dialog.tsx` handles only Escape (`useDismiss`); there is no Enter handler for a default button and no `Cmd+.` anywhere (`git grep "key === '\.'"` finds nothing in the dialogs). Initial focus is `[data-autofocus]` (`R/ui/hooks.ts:70`); `ConfirmHost` autofocuses Cancel on danger and Confirm otherwise (`R/ui.tsx:246`). Only Enter on a focused field submits where a `<form>` exists (26 forms, 21 `type="submit"` in `R/`). Dialog footers put Cancel before the primary (`R/ui/primitives.css:165` `justify-content: flex-end`), which matches macOS. The 400, 520 and 720 widths and 24px padding are non-native, and the footer buttons are 32px.
- Native target: the default button (accent) fires on Return even when a text field is focused (unless the field is multi-line), Esc and Cmd-. fire the cancel button, Tab moves between buttons only when Full Keyboard Access is on, and a destructive alert makes Cancel (or the safe action) the default. Source: HIG Alerts, Sheets; NSButton `keyEquivalent`.
- Fix: in `Dialog`, add `defaultAction?: () => void` that runs on Enter when focus is not in a textarea or a button, and wire `Cmd+.` and Esc to the dismiss. Mark the primary with `data-default` to give C-05 its accent style and the Return label. Files: `R/ui/Dialog.tsx`, `R/ui/hooks.ts`, `R/ui.tsx`, and the 21 dialog forms.
- Severity: medium. Effort: S.

### C-16 Sliders, the 2 `input[type=range]`
- Evidence: `R/pages/Settings.tsx:205` (Glass opacity) and `R/plugins/genui/GenUi.tsx:168`. `R/styles.css:395` `input[type='range'] { width: 100%; accent-color: var(--accent) }` so the thumb and fill are ink, 2 and 0 tick marks.
- Native target: NSSlider: 4px track in grey with the left part in the accent, a round white thumb with a soft shadow (about 21px on macOS 26), tick marks optional. Source: HIG Sliders.
- Fix: `accent-color: var(--sys-accent)` (C-01) is enough with the Chromium native slider on macOS; do not custom-skin it. Files: `R/styles.css:395`.
- Severity: low. Effort: S.

### C-17 Steppers: `type=number` inputs have none
- Evidence: `<input type="number">` in 9 files: `R/components/CcStartOptions.tsx` (2), `R/pages/Usage.tsx`, `R/pages/common.tsx`, `R/plugins/botcomputer/BotComputer.tsx`, `R/plugins/claude-code/ThreadsSettings.tsx`, `WorktreeSettings.tsx`, `sessions/CustomSnooze.tsx`, `R/plugins/genui/GenUi.tsx`, `R/plugins/watches/BotWatches.tsx`. They use the 32px text field (C-09), and Chromium's spin buttons appear on hover.
- Native target: a number field with an NSStepper (up and down small chevrons in a 15x22 rounded control) at its right, arrow keys step, and the stepper is always visible. Source: HIG Steppers.
- Fix: a `NumberField` primitive: text field + a stacked up and down chevron stepper, hides `::-webkit-inner-spin-button`, arrows and Shift-arrows step by 1 and 10. Files: new `R/ui/NumberField.tsx`, `R/styles.css`; swap in the 9 files.
- Severity: low. Effort: S.

### C-18 Progress: the spinner is a ring, bars are thick pills
- Evidence: `R/styles.css:474` `.spinner { 16px; border: 2px solid var(--border-strong); border-top-color: var(--accent); animation: spin .7s linear }`, `R/ui/primitives.css:55` `.ui-spin` the same (800ms). `R/styles.css:451` `.progress { height: 6px; border-radius: full }`; 11 progress implementations: native `<progress>` in 3 files, role-progressbar divs in 9 (`PlanBars`, `DownloadsButton`, `SetupChecklist`, `SettingsContext`, `Usage`, `BotComputer`, `ChromeImportSheet`...). The ring spinner is the Material look.
- Native target: indeterminate spinner = 12 or 16 petal "spoke" spinner (NSProgressIndicator `.spinning`), small sizes 10 and 16. Bars: 6px capsule, accent fill, with a faint track and an animated barber-pole stripe when indeterminate; in an inactive window grey. Source: HIG Progress indicators.
- Fix: replace `.spinner` and `.ui-spin` with an SVG 8-spoke fading spinner (one inline `<svg>` with `<line>`s rotated by `steps(8)` animation); use the same `<Progress>` primitive for the 9 hand-built bars (track `color-mix(text 10%)`, fill `--sys-accent`). Files: `R/styles.css`, `R/ui/primitives.css`, `R/ui.tsx` (`Spinner`), 9 progress files.
- Severity: medium. Effort: S.

### C-19 Disclosure triangles: 21 `<details>`, chevron rotate, no native triangle
- Evidence: `<details` in 21 files (`R/components/entries/EntryView.tsx` 6, `ContextPanel.tsx` 3, `apps/AddMcpDialog.tsx` 3...); `summary { list-style: none }` plus a chevron icon rotating (`R/styles.css:661,667,679,890`). Disclosure uses a right-chevron at 12px, rotating 90 degrees.
- Native target: a small right-pointing triangle (NSButton disclosure triangle) at the leading edge that rotates 90 degrees on open, and outline rows in lists use a chevron in Tahoe (verify). In forms, macOS 26 uses the chevron.right glyph for disclosure groups.
- Fix: one `Disclosure` component with a 10x10 `chevron.right` that rotates, 150ms ease-out, and the label as the click target; remove the `list-style:none` copies. Files: new `R/ui/Disclosure.tsx`, 21 files.
- Severity: low. Effort: S.

### C-20 Badges and chips: bordered rounded rectangles
- Evidence: `R/styles.css:407` `.badge { height: 18px; border-radius: 8px; border: 1px solid var(--border) }`; status variants (`.ok`, `.warn`...) use soft tinted fills. `R/styles.css:960` and `:1172` define `.chip` twice (30px and 26px, rectangular, `text-transform: capitalize`). The notification count on the rail (`.badge.rail-badge`, `:559`) is a warn-colour square-ish badge.
- Native target: count badges are red capsules with white 11px bold text (Dock, Mail, Messages); status labels in Finder tags and Mail are plain colored dots or text in secondary label colour; token fields (Mail recipients) are rounded pills in the accent tint. No 1px borders. Source: HIG Badges, Token fields.
- Fix: `.badge` count variant: red capsule `#ff3b30`, white text, min width 18; status badges drop the border; `.chip` becomes a capsule with a single definition. Files: `R/styles.css:407,960,1172,559`.
- Severity: low. Effort: S.

### C-21 Disabled state is opacity 0.45 and `not-allowed` cursor
- Evidence: `R/styles.css:332` `.btn:disabled { opacity: .45; cursor: default }`; `:369` `input:disabled, select:disabled, textarea:disabled { opacity: .5 }`; `:394` checkbox opacity .45. The newer primitives instead set `color: var(--text-3)` flat, cursor `not-allowed` (`R/ui/primitives.css:48`; 8 `not-allowed` in 2 files). Two disabled looks; the REFERENCE says never dim with opacity.
- Native target: disabled controls keep their shape and show text at about 25% label colour, borders at the same weight, and the cursor stays an arrow. Source: HIG Disabled controls; `NSColor.disabledControlTextColor`.
- Fix: one rule: text `--text-disabled` (label at 25%), fill unchanged, cursor `default`. Remove the opacity rules in `styles.css` and the `not-allowed` cursor. Files: `R/styles.css:332,369,394`, `R/ui/primitives.css:48`.
- Severity: medium. Effort: S.

### C-22 Control sizes: only md 32 and sm 26 or 28, no mini, small or large scale
- Evidence: `R/ui/Button.tsx` has `size: 'md' | 'sm'` (32 and 28); `.btn.sm` is 26 (`R/styles.css:340`); `.chip` 30 and 26; menu rows 32; fields 32; segmented 32; dialog footer buttons 32; palette rows 38 (`styles.css:583`); the 36px glass field and 35px glass bars (`R/ui/glass.css:24-30`). Font sizes follow `--t-13` and `--t-12` for controls. There is no 22, 16 or 20 px row, and `--g-h-field` 36.
- Native target: a size scale per control: mini, small, regular (macOS 15: button 22, small 19, mini 16; 26: larger, verify), with text 13, 11 and 9. Toolbars and inspectors use small; menus and list rows 22 to 24. HIG says controls should keep their size classes rather than scale freely. Source: HIG Layout; WWDC25 310 (control sizes).
- Fix: define `--ctl-h-mini/small/regular/large` tokens in `R/styles.css` (verify values on a Tahoe machine), map `Button size`, `Field`, `Segmented` and `Select` to them, and make dense surfaces (Settings rows, popovers, sidebars) use `small`. The "32 everywhere" rule in REFERENCE.md changes. Files: `R/styles.css`, `R/ui/*.tsx`, `docs/ui/REFERENCE.md`.
- Severity: medium. Effort: M.

### C-23 Tab-order policy: every button is a Tab stop
- Evidence: Buttons, links, and 54 `autoFocus` uses in 40 files are all in the Tab sequence. `git grep` finds no use of the macOS "Keyboard navigation" setting (`AppleKeyboardUIMode`) in `main/` or the renderer. `R/lib/inputMode.ts` sets `data-input="key|pointer"` only for animation.
- Native target: with Full Keyboard Access off (default), Tab moves only between text fields and lists; buttons, checkboxes and pop-ups are skipped; Ctrl-F7 or the System Settings toggle enables every control. Arrow keys move inside lists, segmented controls and radio groups. Source: HIG Keyboards; System Settings > Keyboard > Keyboard navigation.
- Fix: read `systemPreferences.getUserDefault('AppleKeyboardUIMode', 'integer')` in main, send as `data-fka` on `<html>`; with it off, set `tabindex=-1` on buttons through `useFocusTrap` and `Dialog` or CSS `:not([data-fka])` cannot do it, so apply in `R/ui/hooks.ts` where Tab stops are found (`stops` at `hooks.ts:70`). Keep Tab for fields and the composer, and keep a visible-focus skip link for a11y users. Needs an owner decision because it reduces keyboard reach.
- Severity: medium. Effort: M.

### C-24 Text selection and drag: UI chrome is selectable
- Evidence: `user-select: none` in only 10 CSS files, 19 declarations; `body` has none (`R/styles.css:195-199`). So labels in buttons, menus, tabs, sidebar rows and settings headings can be selected by dragging, and double-click selects words in the chrome. `.btn` has `user-select: none` (`:327`) but `.ui-menu-item`, `.ui-seg-item`, `.ui-tab`, `.set-nav` and list rows do not.
- Native target: only content text (messages, documents, fields) is selectable; chrome labels never are, and dragging across a toolbar does nothing. Source: general AppKit behaviour (NSTextField labels are not selectable by default).
- Fix: `body { user-select: none; -webkit-user-select: none }` and `user-select: text` on `.md, .entry, .message, input, textarea, [contenteditable], pre, code, .selectable`. Files: `R/styles.css`, the rendering classes for markdown and tool output. Run the e2e tests that copy text.
- Severity: medium. Effort: S.

### C-25 Press and hover motion: translateY, scale and colour transitions on buttons
- Evidence: `R/styles.css:331` `.btn:active:not(:disabled) { transform: translateY(0.5px) }`; `R/ui/glass.css:75,80` `.g-round:active { scale: .94 }` with a spring; `R/ui/primitives.css:29` buttons transition colours at 120ms; hover raises every row (`.ui-menu-item:hover`, `.ui-btn.ghost:hover`).
- Native target: AppKit buttons have no hover state (toolbar items and sidebar rows excepted) and darken instantly while the mouse is down. No transform. Source: HIG Buttons.
- Fix: remove hover styles from `.ui-btn.secondary`, `.btn` and `.seg` buttons (keep for toolbar icon buttons, which show a bezel on hover), set `transition: none` for press, drop the translate and scale. Files: `R/styles.css:331`, `R/ui/primitives.css`, `R/ui/glass.css`.
- Severity: low. Effort: S.

### C-26 222 raw `<button>` in 112 files bypass `Button`
- Evidence: 222 `<button` in 112 TSX files, the largest: `plugins/boathouse-browser/BrowserTab.tsx` 18, `components/composer/EmailComposer.tsx` 7, `components/BrowserStrip.tsx` 7, `components/entries/reactions.tsx` 6, `components/entries/EntryView.tsx` 6, `components/ThreadSection.tsx` 6, `components/Composer.tsx` 6, `components/BotEditor.tsx` 5. The `uiRatchet` test (`test/uiRatchet.test.ts`) freezes a baseline, so these stay until each file is migrated. They draw their own radius, hover, cursor and focus (C-02, C-04, C-25).
- Native target: one button class per role so the system look is edited once. Source: HIG consistency.
- Fix: migrate in order of visibility (Composer, BrowserStrip, EntryView, ThreadSection, BotEditor), adding a `bare` toolbar variant to `Button` (borderless icon button with a hover bezel only) so icon buttons in chrome fit; lower the ratchet baseline in each PR.
- Severity: medium. Effort: L.

### C-27 HTTP sign-in sheet is a bare HTML page
- Evidence: `main/pageDialogs.ts:66-69` `SHEET` is a one-off HTML document: `body{font:13px -apple-system...} input{padding:5px 7px} button{padding:4px 14px}`; the submit button has no default (accent) style or `Return` highlight, and it is a window rather than a native sheet.
- Native target: Safari and Chrome show the HTTP auth prompt as a sheet attached to the window with an app icon, "Sign in" default button and a "Remember" checkbox. Source: HIG Alerts and Sheets.
- Fix: load the sheet with the same tokens (accent default button, 22 or 28px fields, `color-scheme`), parent to the window with `modal: true`, `titleBarStyle` sheet-like and `sheet` through `BrowserWindow.setSheetOffset`. Files: `main/pageDialogs.ts`.
- Severity: low. Effort: S.

### C-28 Native message boxes: default button choices
- Evidence: `main/pageDialogs.ts:21` `buttons: ['Leave', 'Stay'], defaultId: 1`; `:47` `['Open', 'Cancel'], defaultId: 1`; `:60` `['Quit', 'Cancel'], defaultId: 1`; `main/ipc.ts:128` `['Allow', 'Cancel'], defaultId: 1`, so the blue default is Cancel in four of five prompts. On macOS the first button is on the right, so "Open" is the secondary action although it is the thing the user asked for ("Open link?"). `title` is set although macOS ignores it.
- Native target: the affirmative action is the default (blue, right) unless it is destructive; Cancel sits to its left with Esc. For destructive ("Quit with downloads"), a non-default, destructive button is shown with `NSAlertStyleCritical`. Source: HIG Alerts.
- Fix: put the affirmative first, `defaultId: 0` for non-destructive prompts (`Open link`, `Allow`), keep `Stay` as default for "Leave site?" (Safari does), add `noLink: true`, remove `title`. Files: `main/pageDialogs.ts`, `main/ipc.ts`, `main/meetings.ts`, `main/botDownloads.ts`.
- Severity: low. Effort: S.
