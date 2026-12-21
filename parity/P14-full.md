# P14 (rest): sidebar rows, notifications

Built in this pass:
- settings-misc-07: coding notifications get "How to tell me" (banner and sound / banner only / sound only; default both = old behaviour) and "Toast instead of a banner while Tabs is in front" (default off). Server puts `how`/`toast` on the codenote; main plays a sound or silences the banner; the toast goes to the renderer (`desktop:codeToast`) with an Open action. Per server, not per device.
- threads-projects-03: customizable session rows. Settings > Coding > Session rows: items (title, status pill, state, project, branch, provider, pull request, time, spacer) across top/middle/bottom/hidden lines, order within a line, forms (title one line/wrap, branch icon+name/icon only, provider always/other). Default = the old row. Applies to the Sessions history and Settled lists.
- threads-projects-02: hover card on session rows (state, project, branch, PR, provider, computer, updated).
- threads-projects-06: Bot chat drafts listed with coding drafts (open/discard with undo).

Left out:
- threads-projects-02 "Woke" pill: reason 4, snooze (P15) owns the wake state; gh pr list --state merged --head feat/parity-p15 prints nothing.
- Row layout is not applied to the Active sessions block (its own chip layout).

Settings added: claude-code `notifyHow` (both), `notifyToast` (false), `rowLayout` ('' = default).
Registry rows: coding.notify-how, coding.notify-toast, coding.row-layout.

QA later: sound-only (no banner), banner-only (silent), toast while on another tab, row layout edits reflect in Sessions, hover card, Bot draft jump/discard.
