# P68 Display and accessibility settings (full pass)

Branch feat/parity-p68, built from origin/build 6d0dab27e. No earlier P68 PR existed.

## Rows built
- composer-chat-63 Screen reader announcements: Settings > Chat > Screen reader (Status only default, Status and messages, Everything). New ThreadAnnouncer live region (components/ThreadAnnouncer.tsx, lib/screenReader.ts): Working, Needs approval, Done; finished mid-turn messages; the running step. The closing reply and reasoning are never read. The transcript's own aria-live is now off so the announcer is the only voice. Window-title prefix switch ("Needs approval: Ada - Tabs").
- composer-chat-64 Chat display settings: Chat width (Narrow, Comfortable, Wide 1200, Full), Time format (system, 12-hour, 24-hour, applied to message tooltips, notices, work rows, diff, library, history, plan-bar reset times), separate prompt/code/terminal fonts and sizes, word wrap default.
- settings-misc-23 Screen reader settings: same two rows as composer-chat-63.
- settings-misc-17 Interface tuning: chat width, HTML preview width (Match chat, Wide, Full), panel animation 0-400 ms (already merged by another package as `panelAnimation`, Settings > Appearance; not duplicated here), one panel width for all Bots, Dev and Nightly marker (version pill, striped top edge, none). Effort as word or bars already exists (codeEffortDisplay, coding). Contrast and glass belong to G1 (backlog 2 section 2).
- settings-misc-18 Typography: Separate fonts switch, prompt size 12-20 (default 15 = today), code size 10-18 (13), font pickers with installed fonts when the Local Font Access API allows, fixed-width only for code and terminal, Smooth text, Wrap long code lines (default for code blocks, diffs, file previews, PR review). Terminal size already existed (Coding engine page).
- settings-misc-08 General preferences: Time format, Usage bars show (Used or Remaining), Confirm before deleting (Bot and crew delete), Bot names and timezone already existed.

## Rows or parts left out
- settings-misc-17 contrast and glass opacity controls: reason 4, owned by G1 (glass opacity and Liquid Glass merged as #1562; backlog 2 section 2 drops them from P68).
- settings-misc-17 "keep composer branch and worktree controls visible after a thread starts": the Bot composer has no branch or worktree controls; coding composer is another package's surface. No listed reason fits; not built.
- settings-misc-08 sidebar project grouping, project order, Working section, hidden nav entries, unpin and archive confirmations, quit shortcut modes: Tabs's sidebar is a Bot rail (settings-misc-21 is not_applicable in the T3 audit) and quit is the existing Warn Before Quit switch. No listed reason fits; not built.
- Interface font size 12-20 as a number: the existing Text size (Small, Default, Large zoom) is the interface size, kept on purpose (design-review decision: whole-pixel scale).

## Settings added (server defaults and zod validation)
chatWidth (adds 'full'), htmlPreviewWidth chat, timestampFormat system, usageShows used, screenReaderAnnouncements status, screenReaderWindowTitle false, separateFonts false, promptFontSize 15, codeFontSize 13, promptFontFamily/codeFontFamily/terminalFontFamily '', fontSmoothing true, codeWordWrap false, envBadge pill, sharedPanelWidth false, confirmDelete true.

## QA should check later
- Screen reader (VoiceOver): each level; the transcript no longer reads on its own; title prefix.
- Wide and Full chat widths and HTML preview widths in a split Stage; Full with the composer.
- 12/24-hour in tooltips, notices and plan reset times; Remaining plan bars.
- Fonts: installed-font list in Electron (queryLocalFonts may be refused); terminal font applies to new terminals only.
- Shared panel width across Bots.
- Dev pill in a dev build; striped edge; Nightly detected from a version containing "nightly".
- Settings tests settingsRegistry.test.ts has failures already on build (devices.server, four label mismatches); protocol registry count assertions were already off by 4 and were moved to the new counts.
