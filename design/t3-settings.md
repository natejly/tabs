# T3 Code Settings teardown, mapped onto Tabs

Written 2026-12-19. T3 source: `/Users/natejly/Desktop/personal-agent/refs/t3code` at commit `338f08bc9e` (2026-12-19). Tabs source: `/Users/natejly/Desktop/personal-agent/wt-graph` (read only).

Licence: T3 Code is MIT, `LICENSE` line 3 "Copyright (c) 2026 T3 Tools Inc." (V). Copying the design (layout, spacing, copy structure) is fine. Any code copied verbatim, including the Tailwind class strings in section 2, must carry that notice (a comment or a `THIRD_PARTY` entry naming T3 Code and the MIT text).

Legend: **V** = read in code or contract this session (file:line or file named). **I** = taken from the earlier inventory `audit-1219/t3/settings-misc.inventory.md` (read the inventory, did not re-read the component). **R** = recalled, not verified. T3 paths are relative to `refs/t3code/` and mostly under `apps/web/src/components/settings/` (written `S/`); contracts are `packages/contracts/src/settings.ts`.

Key surprises for the design owner, before the detail:

1. **T3's Settings is solid, not glass.** The Settings modal popup is `bg-background` with a solid sidebar `bg-sidebar` (V: `components/AppRouteModal.tsx` popup class; `S/SettingsSidebarNav.tsx` nav class). Glass in T3 is CSS `backdrop-filter` on popups, dialogs, menus and the composer only, driven by one slider "Glass opacity" 40-100, default 80 (V: `index.css:414-577`, `appInit.tsx:105-113`, `S/AppearanceSettingsPanel.tsx:227-270`). T3 desktop uses no native macOS vibrancy (V: grep of `apps/desktop/src` finds no `vibrancy` or `visualEffect`; window uses `titleBarOverlay`/transparent titlebar colour only, `window/DesktopWindow.ts:100`). So "copy T3 for Settings" does not by itself deliver frosted glass; Tabs already has native vibrancy on the window frame (V: `wt-graph/packages/desktop/src/main/window.ts:84-99`).
2. **Tabs has already copied T3's group card.** `styles.css:1446` says "T3's bg-card/40", and the row grid, 32 px nav rows and search combobox follow T3. The remaining differences are structure (T3: 5 groups, 23 pages, modal route, breadcrumb header, per-row reset, scope selector) and a handful of metrics (section 7.3).
3. **T3 pages are routes, there is no scroll-spy.** Each page is its own route `/settings/<page>`; the nav highlights one page; "deep link" is `/settings/<page>#<row-id>` (V). Tabs is the same shape (page state, no routes).
4. **There is no explicit save anywhere in T3 Settings** except the keybinding row editor and dialogs (V). Tabs is the same (optimistic `patchSettings`).

---

## 1. Information architecture

### 1.1 Shell and navigation (V)

- Settings is a route modal (`routes/_chat.settings.tsx`, `components/AppRouteModal.tsx`): a Base UI dialog over the chat, backdrop click, Esc or the header X closes it and returns focus to the opener only after a keyboard close.
- Left nav `SettingsSidebarNav` (`S/SettingsSidebarNav.tsx`), search box first, then groups. Group order and pages (V: `S/settingsSearch.ts:132-186`, `ALL_SETTINGS_NAV_GROUPS`):

| Group (heading) | Pages in order |
| --- | --- |
| Preferences (heading hidden, space only) | General, Appearance, Chat, Diffs & pull requests, Keybindings, Voice, SnapShots |
| Agents | Providers, Tools, Threads, Browser, Devices, Scheduled tasks |
| Code | Projects, Source control & issues, Worktrees |
| Connections | Environments, Sharing & access, Secrets |
| More (heading hidden) | Maintenance, Labs, About, Archive |

- Conditional entries (V): **Secrets** only when some environment enables secret providers; **Tools** only when an environment has MCP servers or the MCP gateway Labs flag. Search items carry flags (`desktopOnly`, `macOnly`, `windowsOnly`, `environmentOnly`, `secretProvidersOnly`, `mcpGatewayOnly`, ...) that hide results the same way (`settingsSearch.ts:62-84`, filter at `:1921-1924`).
- Detail pages without a nav entry highlight their parent: Diagnostics under Maintenance, Open source licenses under About (V: `SETTINGS_DETAIL_PAGE_PARENTS`).
- Renamed pages redirect (beta to labs, integrations to browser, storage to maintenance) (I).
- An "N MCP servers need attention" button with a warning icon appears above the groups when MCP servers fail; it jumps to Tools for that environment (V).
- Narrow (below 48rem): nav shrinks to a `w-14` icon rail, group headings go `sr-only`, a search icon button expands the search over the page (`max-md:` classes, V). Footer (T3 Connect sign-in and avatar, the "account" surface) is hidden below md (V: `SidebarFooter className="max-md:hidden"`).
- Header (V: `routes/_chat.settings.tsx` `SettingsContentLayout`): `h-12 border-b ps-5 pe-2`, breadcrumb "Settings > Page" (just "Settings" if no page label), right side: "Restore device defaults" (General page only) and a close X with tooltip "Close (Esc)".

### 1.2 Search (V)

- Input in the nav top, role `combobox`, placeholder "Search", aria "Search settings", shows `/` Kbd when empty, a clear X when filled.
- Focus shortcut: Cmd/Ctrl+F or `/` (not while in an input, dialog, popup, context menu or keybinding capture) (V: window keydown in `SettingsSidebarNav.tsx`).
- Index: about 190 static items (`SETTINGS_SEARCH_ITEMS`) plus one item per keybinding command (matched by command id and default keys), minus items unavailable on this platform or connected environments (V: `settingsSearch.ts`, `useAvailableSettingsSearchItems.ts`).
- Matching: all whitespace tokens must be a substring of one of: title, page label, nav label, translated forms, `searchTerms`. Rank by title match, keybinding items last (`secondary`), then registry order (V: `searchSettings`, `settingsSearch.ts:1935-1970`). No fuzzy matching.
- Results are a listbox of rows (icon of the page, title, page name under it in `text-2xs`). Up/Down/Enter, Esc clears. Hover only moves the active row; Enter or click navigates `to: item.to, hash: targetId, replace: true`.
- Landing: row scrolls to centre (smooth unless reduced motion), takes focus (`tabIndex -1`), pulses an inset 2 px ring `color-mix(primary 70%)` for 650 ms, twice (V: `index.css:1047-1067`; reduced motion shows the focus outline instead). Folded "Advanced" groups holding the target open themselves (V: `S/AdvancedSettings.tsx:30-35`). The hash is cleared after handling.
- If the target setting is not available for the current scope or environment, a notice replaces the page ("X requires a supporting environment", "X is not available for the selected target. Choose its owning scope") (V: `SettingsScopeBoundary`).

### 1.3 Keyboard (V + docs/user/keyboard-focus.md)

- Nav items are buttons with `data-settings-section`; Up/Down/Home/End move focus without opening (`settingsSectionNavigation.ts`).
- F6 / Shift+F6 cycle workspace areas; in Settings these are the section list and the content pane (docs).
- Esc closes the modal (ignored for held repeats, IME composition, or when the Esc came from a layer outside the dialog) (V: `AppRouteModal.tsx`). Commit-on-blur fields are blurred first so typed values are saved on close or on Back navigation.
- Route prefetch on hover and focus of nav items (`useSettingsSectionPrefetch`) (V, imported).

### 1.4 Scope and inheritance (V code, I behaviour)

Server-side pages carry a sentence "Applying settings for <all environments | one environment> [in <project> | on <checkout>]" above the first section (`S/SettingsScopeSentence.tsx`, `SettingsPageContainer` renders it first). Device-only pages (`SETTINGS_DETAIL...` `SETTINGS_DEVICE_ONLY_PATHS`: General, Appearance, Chat, Diffs, SnapShots, Environments, Sharing & access, About per the inventory) have none. Order: project override, environment setting, `t3.json`, built-in default (docs/user/project-settings.md). Each server-scoped row shows an inheritance layers icon with states default / environment / inherited / overridden / mixed (V: `settingsLayout.tsx:361-376`, `S/SettingInheritance.tsx`); in a project scope a device-preference row is read-only with the reason "Saved on this device. Select All projects to change it."

**Tabs relevance:** Tabs has per-Bot scope (`SettingsScope = account | bot | mac | device`, registry) but not environment or project layers. Do not copy the layers machinery; see decision D4.

### 1.5 Page by page: sections, rows, controls, defaults

Row titles come from the search registry (`settingsSearch.ts`, V), descriptions from the panel components (V where quoted, I otherwise). Defaults from `ClientSettingsSchema` and `ServerSettings` in `packages/contracts/src/settings.ts` (V, line refs given).

**General** (device; `S/SettingsPanels.tsx` GeneralSettingsPanel, V `:870-1290`)

| Section | Row | Control | Default | Options and description |
| --- | --- | --- | --- | --- |
| Notifications | Thread notifications | Select `sm`, `sm:w-56` | off (`:437`) | Off / Notifications / Sound only / Notifications and sound. "System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while T3 Code is open." Explains missing permission or HTTPS inline (`S/NotificationSettings.tsx`) |
| | In-app notifications | Switch | off (`:439`) | toast for other threads while the app has focus |
| Sidebar | Project grouping | Switch | on = `repository` (`:106`) | "Combine matching repositories across environments." |
| | Project order | Select | `updated_at` (`:94`) | last updated / created / manual. "Order of projects in the sidebar project picker and command palette." |
| | Working section | Switch | on (`:607`) | |
| | Navigation entries | checkbox list | all | hide optional nav entries |
| Confirmations | Unpin confirmation | Switch | off | "Ask before unpinning a thread from the pinned section." |
| | Archive confirmation | Switch | off | "Require a second click on the inline archive action before a thread is archived." |
| | Delete confirmation | Switch | on | "Ask before deleting a thread and its chat history." |
| | Terminal close confirmation | Switch | on | "Ask before closing terminals and stopping their running processes." |
| | Quit shortcut (desktop only, `isElectron`) | Select | hold (`:301`) | Direct / Hold / Double press. "Hold mode also quits on two quick presses." |
| Display | Show usage consumed | Switch | off | bars show consumed instead of remaining |
| | Language | Select `sm:w-40` | en (`:646`) | System default + 11 catalogs. "System default follows your browser or OS language." |
| | Time format | Select | locale (`:86`) | System / 12-hour / 24-hour |

The header button "Restore device defaults" is disabled when nothing differs; click opens a destructive confirm "Restore default settings? This will reset: <list>." then resets all device settings and theme keys (V: `useSettingsRestore`, `SettingsPanels.tsx:470-810`).

**Appearance** (device; `S/AppearanceSettingsPanel.tsx`, `ThemeSettings.tsx`, `TypographySettings.tsx`, V)

- Colors & themes (hidden title, plain variant): theme library: appearance mode (System / Light / Dark, `grid-cols-3 gap-3`), theme cards (`h-[8.75rem]`) each with a light and dark preview that can be paired, "Add theme" (import), "Create theme", "Search community themes" (Open VSX). Built-ins: T3 Chat, Grove, Ocean, Ember, Iris (V: `packages/shared/src/themePalettes.ts:247,382,517,652,787`). Default mode System (V: `settings.ts:324` `""|light|dark|system`).
- Interface section: Contrast (slider 50-200, step 5, default 100, with a mono value chip `bg-muted rounded-md px-2 py-1 font-mono text-xs`, `sm:w-52`) "Adjust the contrast of colors and borders across the interface."; **Glass opacity** (slider 40-100, step 5, default 80) "Higher values make menus, dialogs, and the composer more solid."; Shared panel width (switch, off); Chat width (Select `sm:w-40`: Comfortable (default) / Wide / Full) "Set how wide messages and the composer can grow on large screens."; HTML preview width (Match chat (default) / Wide / Full); Effort display (Word (default) / Bars); Render math (switch, off); Panel animations (slider 0-400 ms, step 25, default 0, ignored under OS reduced motion); Environment identification (artwork default / version pill / none); Composer context (switch, off).
- Typography: Interface font + size (12-20, default 16), Prompt (12-20, default 14), Code (10-18, default 13), Terminal (8-20, default 12), "Separate fonts" switch, Font smoothing (switch, default on, macOS), Word wrap (switch, default on) (V: `settings.ts:189-217,530-535,660`).
- Thread details items, Sidebar thread rows "Customize" drag editor (I).

**Chat** (device; V `SettingsPanels.tsx:1290-1560`): Composer: Rich text composer (on) "Show formatted Markdown as you type."; Send shortcut (Select; Enter / Cmd+Enter for multi-line only / always Cmd+Enter; default Enter) "Choose when Enter sends a prompt or inserts a new line"; Resize image attachments (on) "Scale attached images to at most 2000px on the longest edge. Turn off to keep original dimensions up to 10 MB; some providers reject oversized images in long threads. Saved on this device."; Advanced fold: Show skills in slash menu (on). Follow-ups: Follow-up behavior (Queue / Steer, default steer). Subagents and side chats: open in Side panel (default) / Main view. Opening threads: Open threads at your last message (off). Activity: Tool calls in chat (Show all default / Hide successful / Hide all / Zen) "Hide the commands, edits, and searches agents run. Hide successful keeps failures. Zen shows only final answers. Approvals, questions, and errors always show." Screen reader: Announcements (Status default / Messages / Everything), Window title (off).

**Diffs & pull requests** (device; V): Diffs: Diff layout (Stacked default / Side by side), Hide whitespace changes (on), Default diff file state (Collapsed default / Expanded), Diff colors (Red & green default / Blue & orange). Pull requests: Open subagents, pull requests, and changes panels proactively (off), Open pull requests in app (on).

**Keybindings** (environment; V, see 3.2). **Voice** (I; titles V from registry: Transcribe with, Read aloud, Microphone, Dictation shortcut (Auto default / Hold / Toggle), Transcription language (auto), Dictionary, Project dictionary, Cleanup model, Correction cue, Silence filtering (on), Remove filler words (on), Clean up transcripts (off), Raw audio (off), Transcription models, Hardware and unloading, Streaming transcription (on), Test microphone, Test model). **SnapShots** (desktop): Enabled (off), Include app text (on), Capture shortcut (both Shift keys), Sound (soft-pop default), Flash (on), Animations (on) (V: `settings.ts:647-659`).

**Providers** (server, single environment; I and V partial): instance cards (3.1), Usage access, Usage providers, Text generators, Advanced fold: Automatically update provider CLIs (off, `settings.ts:1506`) "Install newer provider CLIs when no agent is working. Needs provider update checks; pinned or manually installed CLIs are left alone."; Health check interval in seconds, 0 disables (V: `ProviderSettingsPanel.tsx:1184-1271`); Compact idle threads.

**Tools** (server): MCP servers list, "Needs attention", per-project servers, "Found in your agents", add and edit dialog (3.5). **Threads** (server): Default model, Fallback model, Permissions, New threads (workspace mode), Add project starts in, Clone into host folders, Snooze options (up to 8), Usage limits (Resume after usage limits, Snooze until limits reset), Auto-settle (on merge, inactive days 1-90, keep threads with a PR), Text generation (model, Thread title instructions, Response streaming paragraph default / turn, Suggest next prompt) (V titles `settingsSearch.ts`, descriptions V `SettingsPanels.tsx:1290-2480`). **Browser** (desktop-only rows show "Only available in the desktop app."): agent browser access (on), profiles, default viewport, zoom (1.0), appearance (system), recording frame rate (30), key and mouse press overlays (off), Open links in (system default / app), search engine (duckduckgo), auto-show floating preview (on) (V: `IntegrationsSettings.tsx:1690-1723`, defaults `settings.ts:327-358`, `preview.ts`). **Devices**, **Scheduled tasks**, **Projects**, **Source control & issues**, **Worktrees** (branch naming static `t3` prefix / semantic / custom; submodules; start from remote; cleanup rules), **Environments**, **Sharing & access**, **Secrets**: I.

**Maintenance** (server): Updates (provider update checks on; Continue threads after restarts on, "Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments."), Background activity (profile Balanced default / Performance / Battery saver / Advanced overrides; Keep awake while agents work on, "Stop the computer from going to sleep while agents are working..."), Diagnostics link, Storage cleanup and Delete now, Agent feedback (Off / When I ask default / Automatic) (V `SettingsPanels.tsx:2480-2690`, `settings.ts:1219-1230,1505-1511`).

**Labs**: gated by a first-visit warning (`labsWarningAccepted`); all off: Boring sidebar, Thread groups, Group color background, Two-line folder rows, Broadcast mode, Thread pop-out windows, Guest links, Workflows (+ Skipped runs kept), Background compaction, MCP gateway, Simlock device hosts, Fast worktree checkout (V `LabsSettingsPanel.tsx`).

**About**: App section: Version (title includes version, control button "Check for Updates" / "Download" / "Install" / "Checking..." / "Downloading..." / "Up to Date", variant outline `sm`), Update track (Select `sm:w-40`: Stable / Nightly on desktop; Latest / Nightly on hosted), `t3` command row (desktop), Mobile app row, Welcome page; managed-organization row when applicable. Legal section: Privacy policy, Open source licenses (searchable list). Detail pages. (V `SettingsPanels.tsx:200-470,2690-2785`.)

**Archive**: archived threads across environments, search, unarchive, delete (I).

---

## 2. Page and row anatomy (exact visual specs, V)

All values are Tailwind v4 classes as written in the source; px assume the default 16 px root (interface font size default 16, `settings.ts:193`, so `text-sm` 14 px, `text-xs` 12 px, `text-base` 16 px, `text-2xs` 11 px, `index.css:200`).

### 2.1 Modal and layout

| Piece | Spec | Source |
| --- | --- | --- |
| Backdrop | `fixed inset-0 z-50 transition-all duration-200`, utility `dialog-backdrop`: `background: color-mix(background 60%, transparent)` (64% dark) and `backdrop-filter: blur(4px)` | `ui/dialog-styles.ts:1-4`, `index.css:546-554` |
| Viewport | `fixed inset-0 z-50 flex items-center justify-center sm:p-6 lg:p-10`, top padding `max(1.5rem|2.5rem, native titlebar)` | `AppRouteModal.tsx` |
| Popup | `size-full min-h-0 flex flex-col overflow-hidden bg-background text-foreground`, `sm:max-h-[60rem] sm:max-w-[80rem] sm:rounded-2xl sm:border sm:shadow-2xl/40`, enter/exit `transition-[opacity,scale] duration-150 ease-out`, `scale-[0.985] opacity-0` at start and end. Below sm it fills the window. | `AppRouteModal.tsx` |
| Radii | `--radius: 0.5rem`; `rounded-xl` = 12 px, `rounded-2xl` = 16 px; `--control-radius: 0.5rem` | `index.css:112,312-317,1245` |
| Nav | `<nav class="flex w-60 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground max-md:w-14">` | `SettingsSidebarNav.tsx` |
| Nav inner padding | `SidebarGroup`: `p-[var(--sidebar-content-inset)]` = 8 px; sections separated `gap-4`; group heading `px-2 text-xs font-medium text-sidebar-muted-foreground/80`; items `gap-1` | `ui/sidebar.tsx:852`, `SettingsSidebarNav.tsx` |
| Nav search | `h-8 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover`, icon `size-4`, input `text-sm font-medium` no border (it is unstyled and sits in the same row) | `SettingsSidebarNav.tsx`, `ui/sidebar.tsx:765-776` |
| Nav item (`SidebarMenuButton`, default size) | `h-8 rounded-[--control-radius] px-[--sidebar-row-content-inset] (0.625rem=10px) py-1.5 text-sm gap-[--sidebar-control-gap] (8px)`, default `font-medium text-sidebar-muted-foreground/80`, hover `bg-sidebar-row-hover text-sidebar-foreground`, active (pressed) `bg-sidebar-row-active`, selected `data-[active=true]:bg-sidebar-row-selected font-medium text-sidebar-foreground`, focus `ring-2 ring-inset ring-ring`; icon `size-4` colour `--sidebar-icon-color` (muted foreground mixed 85% into sidebar) | `ui/sidebar.tsx:888-909` |
| Search result row | `SidebarMenuButton size="sm" h-auto min-h-10`; title `text-sm font-medium`, page name `text-2xs text-sidebar-muted-foreground/75` | `SettingsSidebarNav.tsx` |
| Content header | `<header class="flex h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2">` | `routes/_chat.settings.tsx` |
| Scroll area | `topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto` with `data-settings-page-scroll` | `settingsLayout.tsx` `SettingsPageContainer` |
| Page container | `mx-auto flex w-full flex-col gap-6 px-5 pt-6 pb-12 sm:px-6` + width `max-w-4xl` (896 px, "readable", the default for Settings; `wide` = `max-w-5xl`, `expanded` = `max-w-6xl`) + `gap-8` from Settings (32 px between sections) | `WorkspacePageContainer.tsx`, `settingsLayout.tsx` |

### 2.2 Section

`SettingsSection` (V `settingsLayout.tsx:SettingsSection`): wrapper `space-y-2.5` (10 px between title and card). Title row `flex min-h-7 flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 sm:px-4`; `h2` `flex min-h-7 items-center gap-2 text-base font-semibold text-foreground` (16 px, 600); optional `titleAction` (icon button beside the title), `headerAction` (right), `description` under the title `w-full text-xs text-muted-foreground`. `hideTitle` renders an `sr-only` h2. Variants: `grouped` (card) and `plain` (`space-y-1`, no card; used for Providers list and the theme library).

### 2.3 Group (card)

`SettingsGroup` (V `S/SettingsGroup.tsx`): `relative overflow-visible text-foreground`; grouped: `rounded-xl border border-border/60 bg-card/40 shadow-xs/5`; dividers between children: `*:not-first:border-t *:not-first:border-border/50` and rows forced `rounded-none`. So the card is a translucent 40% fill of `--card` over the page, 1 px border at 60% of `--border`, hairlines at 50%.

### 2.4 Row

`SettingsRow` (V `settingsLayout.tsx:SettingsRow`):

- Row root: `group/settings-row @container/settings-row rounded-xl px-3 sm:px-4 py-3` (`pt-3 pb-1` when it has children such as an expandable body); `aria-disabled:opacity-64`; `tabIndex -1`, `data-slot="settings-row"`, `id` is the deep-link target.
- Layout: below a 32 rem container (container query, not viewport) the control stacks under the copy (`flex-col gap-3`); at 32 rem and up `grid grid-cols-[minmax(0,1fr)_auto] items-center gap-8`.
- Copy column `min-w-0 flex-1 space-y-1`: title line `flex min-h-5 items-center gap-1.5` containing `h3.text-sm.font-medium.text-foreground` (14 px, 500), then optional reset button and inheritance icon, each in a `h-5 w-5` slot. Description `max-w-2xl text-pretty text-xs leading-normal text-muted-foreground` (12 px, max 672 px). Optional status line `pt-0.5 text-xs text-muted-foreground`.
- Control column: `flex w-full min-w-0 shrink-0 items-center gap-2`, `@min-[32rem]: w-auto justify-end`, and any select trigger inside gets `min-w-40` (160 px) at that width. Individual rows add width classes: Select `size="sm" className="w-full sm:w-40"` (160 px) for most; `sm:w-56` (224 px) for notifications and compact-idle; slider rows `w-full sm:w-52` (208 px).
- Reset to default: `SettingResetButton`: ghost-muted `icon-micro` (20 px) with an `Undo2` icon `size-3`, tooltip "Reset to default"; shown only when the value differs from default. After click, focus moves to the row (V `settingsLayout.tsx:SettingResetButton`).
- Locked or managed: control wrapped in `SettingsInertControl`: `opacity-50`, `cursor-not-allowed`, `inert`, tooltip and `aria-description` give the reason ("Managed by <org>.", "Saved on this device. Select All projects to change it.", "This connection lacks permission to change settings on ...").
- Unavailable group: `SettingsUnavailableGroup` shows a `bg-muted/20` info strip with a warning-coloured info icon, copy `text-xs leading-relaxed text-muted-foreground`, and fades the rows `[&_h3]:opacity-64 [&_p]:opacity-64`.
- Advanced fold: `AdvancedSettings` collapsible: trigger `min-h-10 w-full gap-1.5 px-3 sm:px-4 text-xs font-medium text-muted-foreground hover:text-foreground`, chevron `size-3.5` rotating 90 degrees in 150 ms; panel has `border-t border-border/50`, rows get dividers. State is local (resets closed) and opens for a search hit.

### 2.5 Controls (V `components/ui/*`)

- **Switch** `ui/switch.tsx`: Base UI Switch; track `h-[calc(thumb+2px)] w-[calc(thumb*2-2px)] rounded-full p-[2px]`, thumb `--thumb-size: 20px` on touch widths and `16px` from sm (`sm` size variant 16/14 px); checked `bg-primary`, unchecked `bg-input`; thumb `bg-background shadow-sm/5`, slides `translate-x-[calc(thumb-4px)]`, 200 ms colour transition, 150 ms thumb, press stretches 1.1x; focus `ring-2 ring-inset ring-ring ring-offset-1`; disabled `opacity-64`; `mixed` state supported.
- **Select trigger** `ui/select.tsx`: `rounded-lg border border-input bg-background shadow-xs/5 text-base sm:text-sm`, default `min-h-9 sm:min-h-8`, `size="sm"` `min-h-8 sm:min-h-7` (28 px), `px-[calc(--spacing(2.5)-1px)]`, chevron `size-3.5 opacity-70`, dark `bg-input/32`, focus `border-ring ring-[3px] ring-inset ring-ring/24`, invalid `border-destructive/36`. Popup: `SelectPopup align="end" alignItemWithTrigger={false}`; items usually `hideIndicator` (no check mark).
- **Button** `ui/button.tsx`: `rounded-[--control-radius] border font-medium`, `sm:text-sm`, sizes: `sm` `h-8 sm:h-7`, `xs` `h-7 sm:h-6 text-xs`, `icon-micro` `size-5`, `icon-xs` `size-7 sm:size-6`; variants `outline` (`border-input bg-popover shadow-xs/5 hover:bg-accent/50`, dark `bg-input/32`), `ghost`, `ghost-muted` (muted text, hover `bg-accent`), `link`. Press scales `0.97`.
- **Slider** (`.settings-slider`, `index.css:1093-1170`): track `0.375rem` high, `rounded-full`, filled with `--primary`, remainder `contrast-muted-foreground 22%`, inset 1 px border; thumb 1 rem circle, 2 px primary border, `--background` fill, hover scale 1.08; value chip left of it (`min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums`).
- **Input** `ui/input.tsx`: heights `h-8.5 sm:h-7.5` (default), `size="sm"` `h-7.5 sm:h-6.5`, `compact` `h-7`, `font="mono"`; wrapper spans carry the border and focus ring.
- **Kbd**: `h-5 min-w-5 rounded px-1 text-xs font-medium text-muted-foreground bg-foreground/[0.07]`.
- Forced-colors fallbacks exist on switch, sidebar buttons and focus rings (V).

### 2.6 Colour tokens (V `index.css:1240-1388`)

Light: background zinc-25, card white, foreground zinc-900, muted-foreground zinc-500, accent zinc-100, border zinc-200, input zinc-300, primary `oklch(0.488 0.217 264)` (blue), sidebar zinc-50, sidebar-row-hover zinc-25, row-selected white. Dark: background `#000`, card neutral-950 97% mixed with white, border `white/8%`, input `white/11%`, accent `white/4%`, primary `oklch(0.571 0.21 264)`, sidebar = card, row-selected = muted. `--glass-blur` 12 px light / 16 px dark, saturation 1.14 / 1.08, `--glass-opacity` 80% (V `index.css:129-131,166-167`).

### 2.7 Special row patterns

Search-target pulse (2.2 above, V). Inline status copy, `PolicyTooltip` info icon (ghost-muted `icon-micro`, `InfoIcon size-3.5`). Number steppers with "Decrease/Increase" aria labels and commit on blur or Enter (V `commitNumberFieldOnEnter.ts`: Base UI commits on blur not Enter, so Enter blurs and refocuses). Provider detail pane flattens nested groups (`[data-provider-detail] [data-slot="settings-group"]` transparent, `index.css:1440`).

---

## 3. Special pages

### 3.1 Models and providers (V partial)

`ProviderSettingsPanel.tsx` renders a plain-variant section titled Providers with a `+` icon button (`Add provider`) next to the title and a header action pair: "Update all / Update now" and a refresh button reading "Checked <relative time>" (`RefreshIcon` spins). A device tab strip (`min-h-11`) picks the environment when several. Each instance is a `ProviderInstanceCard` (settings-row styled card with status dot and version `code.text-xs`, auth email, enable Switch (`ProviderInstanceCard.tsx:1306,1478`), expandable body). Body: executable path (description "Executable name or path on this environment."), config fields rendered from the driver schema (labels, descriptions, placeholders, select options, secret fields with "Stored secret, enter a new value to replace"), environment variables editor (name input `sm:w-44` mono, value, lock toggle, remove), Models section (list, "Add custom model", move up/down, hide from picker with "Shown in picker" checkbox, edit name and options, remove custom model), authentication (embedded terminal for CLI sign-in), reset and delete (confirm dialogs "Reset the X provider to its defaults?" and "Remove the X provider instance?"). Drivers: Codex, Claude, Antigravity, Grok, OpenCode, Pi, Kiro, Muse, ACP and more (docs/user/providers-*.md). Per-model preferences: `hiddenModels`, `modelOrder`, `favorites` in settings (V `settings.ts:389-398`).

Text generators (I, `TextGeneratorsSettings.tsx`): OpenAI, Anthropic, OpenRouter, custom OpenAI-compatible base URL; Test and Show models buttons.

### 3.2 Keybindings editor (V)

- Page: one section titled Keybindings; header strip `px-3 py-3 sm:px-4 flex-wrap gap-2` with a search `InputGroup` ("Search keybindings", `h-9 sm:h-8`), "Add keybinding" outline button and an icon button "Open keybindings.json". Browser build shows a warning triangle notice "The browser may claim some shortcuts first. The desktop app receives them all."
- Rows grouped under group titles in this order (V `KeybindingsSettings.logic.ts:270-299`): Navigation (navigation, sidebar, rightPanel, commandPalette, filePicker, projectSearch, editor), Threads (thread, chat, pullRequest), Composer (composer, modelPicker), Terminal, Preview & diff, Appearance (theme, appearance, themeEditor), Project scripts, Other. Each group is a `SettingsGroup` card with divided rows.
- Row: label (command name; tooltip shows command id), a pill button showing the current chord (`h-8 sm:h-7 rounded-md border border-transparent px-1.5 hover:border-border/70 hover:bg-accent`) or "Unassigned"; click starts recording (an `Input` size `sm`, mono, `w-44`, placeholder "Press shortcut", `data-keybinding-capture`); a "when" expression chip (`font-mono`, "Always" if empty) opening a visual condition builder (popover `w-[min(34rem,calc(100vw-2rem))]`, groups with `&&` / `||`, negate toggles, a text expression with validation "Unknown condition: ..."); a `Save` button appears only when dirty ("Saving" while pending); actions menu (ellipsis, opacity 0 until row hover or focus, always visible on coarse pointers): Reset to default, Unassign, Remove. Conflict warnings: "Conflicts with <command>. The most recent matching binding wins when both conditions can apply." Empty row text: "No keyboard shortcut assigned. Click Unassigned to set one." Empty search: "No keybindings match your search."
- Storage: `keybindings.json` on the environment host as an ordered rule list; last matching rule wins; new defaults are merged at startup without overwriting customised commands (docs/user/keybindings.md, V).
- Read-only states: "Connect an environment to change keybindings." and "This connection can view keybindings but cannot change them." (V).

### 3.3 Appearance and themes (V)

Theme library (section 1.5). Theme editor (`ThemeEditorPanel.tsx`, I): side panel; name, light or dark base; two-colour simple mode (background plus accent) or Advanced per-role colours grouped Foundation / Brand & content / Search / Context / Status, with a filter and an Inspect picker (`themeInspector.ts`); live preview; Custom CSS field (`ThemeCssEditor.tsx`) with external loading blocked; export JSON; duplicate; remove. Import dialog accepts T3 or VS Code theme JSON (paste or drop). Community themes search Open VSX. Environment themes published from `~/.t3/userdata/themes/<id>.json` with `t3 theme set` (docs/user/appearance.md, V). Shortcuts: Cmd+Option+A theme picker, Cmd+Option+Shift+A cycle mode, Cmd+Option+Shift+T toggle editor (V docs).

### 3.4 Notifications (V)

Only two device rows (General > Notifications, table above); permission logic in `S/NotificationSettings.tsx`. Mobile push is separate (docs/user/mobile-notifications.md, not read). No per-event matrix; the single select covers finish, fail and needs input.

### 3.5 Git and terminal (V partial)

- Git lives in three places: **Source control & issues** (host accounts and tokens per provider, issue trackers, Automatically pull, Default merge method, Remove agent credits when merging, Commit and pull request writing style "repo conventions" default plus custom instructions, Follow pull request templates (on), writer model, Review guides with model and instructions) (V titles `settingsSearch.ts:1176-1300`, descriptions V `SourceControlWritingSettings.tsx:214-560`); **Worktrees** (Worktree location, Branch naming Static (prefix) / Semantic / Custom with "Branch prefix" "For example, t3 or t3/ produces t3/add-search. Leave empty for no prefix." and "Branch naming instructions", Submodules, Start from remote, cleanup rules, Fast worktree checkout in Labs) (V `BranchNamingSettings.tsx:43-155`); **Maintenance** (Git fetch interval, default 30 s, I).
- Terminal has no Settings page. Terminal font and size are in Appearance, quit and close confirmations in General, scrollback fixed at 5,000 lines and 8 MiB, shell override via env var `T3CODE_TERMINAL_SHELL` (V docs/user/terminal.md).

### 3.6 MCP (V)

Tools page: section "MCP servers" with "Add server"; rows show status words and the reason line (e.g. "Runs on this machine; agents start it themselves.", "Needs no sign-in. Every agent gets it.", "Turned off in settings."), Sign in / Sign out / Check again / Edit / Remove buttons; "Needs attention" section for failures; "This project's servers" when scoped to a project; "Found in your agents" lists servers discovered in provider configs to adopt; approvals list with Revoke and Reset all. Add dialog: Name (rule "lowercase letters, digits, - and _, starting with a letter", validated inline), transport select Command / URL, URL or command, Arguments one per line, Headers or Environment variables, OAuth client registration Automatic / Manual (Client ID, secret "Saved. Type to replace it.", issuer, token endpoint). Buttons Cancel and Add server or Save. Gateway off notice links to Labs.

### 3.7 About and updates (V)

See About in 1.5. Update machinery: update button also at the bottom of the app sidebar, track switch moves connected machines (docs/user/updating.md, V). Open source licenses page: searchable list by package, version, license or component (I).

### 3.8 Account (V)

There is no Account page. The only account surface is the T3 Connect sign-in button and avatar in the Settings nav footer (lazy `T3ConnectSidebarSignIn`, `T3ConnectSidebarAvatar`, hidden below md) plus Sharing & access rows for T3 Connect (I).

---

## 4. Behaviour

| Topic | T3 behaviour | Source |
| --- | --- | --- |
| Save model | Autosave per control. Client (device) settings persist to the browser store or desktop `DesktopClientSettings` file (atomic temp-file plus replace); server settings patch over RPC `server.updateSettings` with set/reset and live push. No page-level Save or Cancel. Explicit Save only in the keybinding row editor and in dialogs (MCP, provider add, theme editor). | V `hooks/useSettings.ts`, `desktop/src/settings/DesktopClientSettings.ts` |
| Validation | Schema-bounded values (e.g. contrast 50-200, fonts, days 1-90); number fields commit on blur or Enter and clamp or refuse out-of-range; name and URL fields show an inline problem line; font pickers refuse non-monospace for code and terminal (I); keybinding "when" expressions validated live. | V `settings.ts`, `commitNumberFieldOnEnter.ts`, `McpServerDialog.tsx:440-480`, `KeybindingsSettings.tsx` |
| Reset | Per-row Undo icon shown only when changed, plus "Restore device defaults" in the General header with confirm listing what changes. Keybindings: Reset to default per row. Server scopes: Reset overrides to inherited value. | V |
| Restart-required | No generic mechanism. Only specific copy: OTLP endpoints "apply after a server restart" (I), database space reclaim restarts that server with an estimated offline time (I), open threads "may need a restart to pick up" a changed option (V `SettingsPanels.tsx:647`). | V/I |
| Error handling | Toasts: "Couldn't save. Try again." (Labs), "Unable to save keybinding", provider update failures. | V |
| Permission | Read-only state per row with a reason tooltip; whole sections go `inert` (keybindings). | V |
| Search filtering | Section 1.2. | V |
| Keyboard | Section 1.3. | V |
| Motion | Panel open/close and search pulse respect `prefers-reduced-motion`; modal enter/exit 150 ms scale 0.985. | V |
| i18n | Every string is a `gt` or `msg` message; 12 locales incl. RTL via `textDirection()`. | V/I |
| Managed policy | Admin policy locks paths; locked rows show organisation name. | V `settingsLayout.tsx:isManagedSettingPath` |

## 5. Desktop vs web

- Row visibility via `isElectron` and `window.desktopBridge` (V): Quit shortcut (General), `t3` command row and Update track channel names (About: desktop shows Stable/Nightly with a switch dialog; hosted shows Latest/Nightly via redirect), SnapShots page, Browser page rows (disabled with "Only available in the desktop app."), thread pop-out windows (Labs), WSL and Windows rows (`windowsOnly`), macOS-only rows (fast worktree checkout, Apple Speech) (`macOnly`).
- Keybindings: browser shows a notice that the browser may claim shortcuts; desktop receives all; `mod+1-9` default to `isDesktop` (V docs).
- Window chrome: desktop modal clears the macOS traffic lights via `useNativeTitlebarHeight` and the `max-sm:` drag strip (V `AppRouteModal.tsx`).
- Notifications: web needs permission and HTTPS; desktop uses system notifications (V `NotificationSettings.tsx` copy).
- Client settings storage: web uses browser storage (with cross-tab sync `subscribeBrowserClientSettingsWrites`); desktop keeps a JSON file (V).
- Mobile has its own Settings app (`apps/mobile`, `apps/mobile-nitro`) with Material You options; not read (R).

---

## 6. Tabs as it stands (V unless stated)

Files: shell `wt-graph/packages/desktop/src/renderer/src/pages/Settings.tsx` (328 lines), row `pages/settingRow.tsx`, section `pages/common.tsx:15` (`Sec`), search `pages/SettingsSearch.tsx`, nav/page model `lib/nav.ts`, registry `wt-graph/packages/protocol/src/settings-registry.ts` (one entry per row: id, section, label, keywords, retired names, scope `account|bot|mac|device`, `key`, tier `everyday|more|dev`, platforms, conditional), page names `protocol/src/settingsNames.ts:8`, CSS `styles.css:1407-1480`, `glass.css`. Tests: `test/settingsRegistry.test.ts` (every registry id marked exactly once via `data-setting`; labels on rows equal registry labels; single-page files' rows registered for their page; `rowShown` ids valid; Dev pages hold only dev rows), `test/settingsPages.test.ts` (core owns labels; plugins only join existing pages; no hardcoded plugin pages), `test/settingsFreeze.test.ts` (frozen `SETTINGS_PAGES`, `ADVANCED_PAGES`, `ALIASES`, `SHORTCUTS`), `test/settingsNavHelper.test.ts` (e2e nav labels equal nav), `test/codeSettingsParity.test.ts` (Claude Code app page content is the same inside and outside Dev mode), also `settingRow.test.ts`, `settingsNames.test.ts`, `settingsPatch.test.ts`, `schemaSettings.test.ts`. Any restructure must update `settingsFreeze.test.ts` deliberately.

- Shell: Settings is a main view (`View = chat | library | settings`), not a modal. Esc leaves to chat unless a field, menu or dialog wants it. ArrowUp/Down move between page tabs (`role=tablist`, vertical). A `<select>` replaces the nav on narrow widths.
- Pages today (frozen): General, Serving (`backends`), Models, Safety, Connections, Shortcuts, Advanced, then Dev mode group: Agent tuning, Engines & Macs, Server & logs. Dev pages appear only in Dev mode. Plugins add blocks to pages via `plugins/*/settings.tsx` `settingsPages`.
- Search: combobox, registry-backed, 8 hits, keyword and retired-name aware, "removed settings" notes, hit flash `outline 2px` for 1.8 s, Bot-scoped rows open the Bot editor.
- Row: grid `minmax(12rem,1fr) minmax(0,auto)`, gap 32 px, label 13 px/500, description 12 px `--text-3` max 42 rem, control width `min(16rem,100%)`. Section: `.settings-page > .sec`: title 17 px/600, card = `--set-card` (`surface 55% over transparent`) with `1px --border`, radius `--radius-md` (12 px) on first and last row, row padding `--s-3 --s-4` (12/16). Content column `max-width: 720px`; nav `232px`; whole shell `max-width: 1064px`, gap 48 px.
- Save: optimistic `patchSettings`; errors show a banner (`Settings.tsx` `save`). No per-row reset, no restore defaults. Number fields (`NumberInput`) commit on blur or Enter and refuse out-of-range.
- Tiers: `everyday` shown; `more` inside the page's collapsed More group (`MoreSec`, `MoreRows`); `dev` hidden until Dev mode.
- Appearance: Theme (Segmented: Light, Dark, Midnight (T3-like)), Panel side, Show Bot names, Accent swatches, Font, Text size, Show tool calls (Bot chats, coding sessions); no contrast, glass, font size, width settings (`Settings.tsx:177-230`). Radius, chat width and bubbles were deliberately removed ("one fixed look", `settings-registry.ts` `REMOVED_SETTINGS`).
- Glass in Tabs: native vibrancy on the window frame, rail glass tokens, and a documented rule: "Modal-like surfaces (dialogs, sheets, menus, popovers, toasts): solid, never glass" (`styles.css:60-63`, `glass.css:1-12`).
- No About page. Updater exists (`main/updater.ts`), off unless a private GitHub token is in the environment; no UI surface (R: no renderer reference found by grep).

## 7. Mapping: T3 to Tabs

### 7.1 Page map (same / different / missing)

| T3 page | Tabs equivalent | Status |
| --- | --- | --- |
| General | General (Look and feel is inside it; Bots, Time and work, Dev mode, Browser, Get started) | different: Tabs merges Appearance into General; no sidebar or confirmation rows because Tabs has no thread sidebar sorting |
| Appearance | General > Look and feel | different, much smaller (theme 3, accent, font, text size, panel side, bot names) |
| Chat | General > Look and feel > Bot chats / Coding sessions (tool calls only) | missing: send shortcut, rich text, follow-up steer/queue, image resize, open-at-last-message, screen reader |
| Diffs & pull requests | none | missing (Tabs has file review and doc diffs but they are always on) |
| Keybindings | Shortcuts (quick entry shortcut rebind plus read-only list) | different: only one rebindable shortcut |
| Voice | removed (dictation archived, `REMOVED_SETTINGS`) | missing by decision |
| SnapShots | none | missing, out of scope |
| Providers | Models > Connect, Local models, Models on this Mac, Coding agents | different: Tabs groups by use rather than per-instance cards |
| Tools (MCP) | Connections > Apps (custom app = MCP) plus app detail "What it can do" | different |
| Threads | Models (Main model, Background model), Safety (autonomy), Advanced (Thinking effort) | different: Tabs has no thread defaults page |
| Browser | General > Browser (import, passwords, history, sites, Bot tabs open on, logins for Bots) | same idea, richer in Tabs |
| Devices | Connections > Paired devices, Advanced > Connect to another Tabs | different |
| Scheduled tasks | Bot editor > Routines | different (per Bot) |
| Projects | none (Tabs has coding sessions per repo in the Claude Code app page) | missing |
| Source control & issues | Connections > Claude Code app: Branch prefix, Worktree location, Clean up finished worktrees, Notify, Report to, Global setup | partly same |
| Worktrees | same Claude Code app page | same, folded in |
| Environments | Serving (`backends`) | same intent |
| Sharing & access | Connections > Paired devices, Advanced > Server & logs > Phone access | different |
| Secrets | Safety > Secrets (`apps.view.vault`) | same |
| Maintenance | Advanced (Setup, Work), Server & logs, Agent tuning | different |
| Labs | none (Tabs uses Dev mode) | missing; Dev mode plays that role |
| About | none | missing |
| Archive | none visible in Settings | missing |

### 7.2 Row map for the T3 settings that matter

| T3 row | Tabs | Status |
| --- | --- | --- |
| Thread notifications (mode select) | Connections > Notifications (ntfy switch, `general.notifications`, `budget.ntfy`) | different: phone push only, no desktop alert mode |
| Color scheme / theme | Theme segmented Light/Dark/Midnight | different: no System option (Tabs removed `system`; `REMOVED_THEMES`), no custom themes |
| Contrast, Glass opacity | none | missing |
| Chat width | removed on purpose | different |
| Interface/prompt/code/terminal font size and family | Font (4 choices), Text size (3) | different, smaller |
| Panel animations | none (motion is fixed, `docs/motion.md`) | missing |
| Render math | none | missing |
| Language, Time format | Timezone only | different |
| Quit shortcut, confirmations | none | missing |
| Send shortcut | none (Enter sends) | missing |
| Follow-up steer or queue | none | missing |
| Tool calls in chat | Show tool calls x2 (switches) | different: T3 four-way (all, hide successful, hide all, Zen) |
| Diff layout etc. | none | missing |
| Keybinding editor | Quick entry shortcut only | missing (rest is frozen by `settingsFreeze.test.ts`) |
| Default model / Fallback model | Main model; fallback was removed ("Backup model") | same / removed |
| Permissions (default) | Safety > How much Bots do on their own, approvals by area | same, richer |
| Text generation model | Background model (`models.reviewer`) | same |
| Response streaming | none | missing |
| Auto-settle, snooze | none | missing |
| Provider update checks, auto-update CLIs | Models > Coding agents (version rows) | partly |
| Keep awake while agents work | none found in registry | missing |
| Background activity profile | none | missing |
| Agent browser access | Bot-level and Browser section (Bot tabs open on, logins for Bots) | same intent |
| Worktree branch naming and location | `coding.branch-prefix`, `coding.worktree-location`, `coding.worktree-cleanup` | same |
| Source control writer model, templates | none | missing |
| MCP servers | Add a custom app; app "What it can do" | same intent |
| Secrets providers | Secrets (vault) | same |
| Update track, version, Check for Updates | none | missing |
| Open source licenses, privacy policy | none | missing (the licence note above makes a Licenses entry advisable when T3 code is copied) |
| Restore device defaults, per-row reset | none | missing |
| Telemetry export, diagnostics | Server & logs (Raw health, Loop log, Recent errors) | same intent |
| Managed policy | none | missing, niche |

### 7.3 Tabs settings with no T3 equivalent: where they would live in a T3-shaped structure

| Tabs setting (registry id) | T3-shaped home |
| --- | --- |
| Show Bot names, Panel side (`appearance.*`) | Appearance > Interface |
| Accent | Appearance > Colors & themes |
| Dev mode (`general.dev-mode`) | Labs (T3's opt-in fold) |
| Get started / run setup again | About |
| Timezone, Unfinished work (resume) (`general.timezone`, `autonomy.resume`) | General > Display / Maintenance (Continue threads after restarts is T3's twin) |
| Autonomy level, Always ask before, Always allow, Never allow, per-surface approvals, Trusted sites, Stop all (`autonomy.*`, `health.kill-switch`) | Threads > Permissions (T3 puts default permission mode there) with the rest as a new **Safety** page in the Agents group; T3 has no equivalent depth |
| Spending caps, Usage details (`usage.*`) | T3 has a Usage page outside Settings (Cmd/Ctrl+U) and Providers > Usage providers; keep as Models > Spending or move to a Usage view |
| Models: Main model, Background model, Thinking effort, ChatGPT plan, Claude plan, Engine accounts, Coding engine | Providers (instances) and Threads > Text generation |
| Memory rows, Context tuning, Retrieval, Compaction (`memory.*`, `context.*`) | no T3 equivalent: Advanced / Dev pages (Agent tuning) |
| Computer / Bot computers (`computer.*`) | no T3 equivalent: Devices |
| Routines (`routines.*`) | Scheduled tasks |
| Paired devices, Phone access, Connect to another Tabs (`devices.*`) | Sharing & access / Environments |
| Browser logins, passwords, history, site permissions | Browser |
| Webhooks, Dashboard style (`health.webhooks`, `appearance.dashboard-style`) | Labs or Advanced |
| Apps, Skills, Plugins, Unsigned plugins (`apps.*`) | Tools (MCP) plus a Skills row set; Plugins to Labs |
| Backups (`apps.view.backup`) | Maintenance |

### 7.4 Metric gaps if Tabs adopts T3 spec literally

| Item | T3 | Tabs now | Note |
| --- | --- | --- | --- |
| Nav width | `w-60` 240 px | 232 px (`styles.css:1415`) | |
| Nav item height | `h-8` radius 8 | 32 px, `--radius-sm` 8 | same |
| Page title | none per page (breadcrumb in header) | `sr-only` h1 | T3 header is 48 px |
| Section title | 16 px/600 | 17 px/600 | |
| Row title | 14 px/500 | 13 px/500 | Tabs 13 px scale is whole-px `--t-13` |
| Row description | 12 px, `max-w-2xl` | 12 px, 42 rem | same |
| Card radius | 12 px | 12 px (`--radius-md`) | same |
| Card fill and border | `card/40`, `border/60`, dividers `border/50` | `surface 55%`, `--border` | |
| Content max width | 896 px | 720 px | |
| Section gap | 32 px | 32 px (`--s-8`) | same |
| Control widths | select 160 px, wide 224 px, slider 208 px | `min(16rem,100%)` = 256 px, select min 160 | |
| Search hit | ring pulse 650 ms x2 | outline 1.8 s | |
| Reset glyph | `Undo2` `size-3` in ghost-muted icon-micro | none | |
| Delivery | modal over app with 4 px blur backdrop | full view | |

---

## 8. Decisions for the design owner

See the returned decision list; summary: modal vs view, how far to copy structure (pages and groups), glass in Settings, per-row reset and restore defaults, scope layers, which missing settings to add, About page, keybinding editor, themes, and the licence entry.

## 9. Not verified

- Voice, Devices, Scheduled tasks, Projects, Environments, Sharing & access, Secrets, Archive, Source control account UIs and Storage cleanup were not read line by line (inventory only). Their row titles are verified from the search registry; descriptions and controls are not.
- Mobile apps (`apps/mobile*`) were not read.
- T3 theme palette colour values per built-in theme were not read.
- Tabs `main` branch vs the `wt-graph` worktree: all Tabs facts are from `wt-graph`; `main` may differ.
- No screenshots were taken; visual specs come from class names, not from rendering.
