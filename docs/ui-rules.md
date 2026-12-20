# UI design rules

Nate's rules for every Boathouse UI change (desktop, iOS, plugins). Reviewers and agent runs should check against these.

## UI design rules

1. **No AI slop.** Minimal, clean UI with no decorative excess: no gradients or glow, no emoji ornamentation, no filler copy, no generated icons. Exception: Liquid Glass (Appearance setting, on by default) uses a rim gradient and a sheen on the `.g-*` primitives only; nothing else.
2. **As minimal as possible while still exposing features.** Every feature should be reachable; nothing extra should be on screen to reach it.
3. **No "Emmanuel editions".** No ornate or over-designed variants of the same UI (Nate's term for fancy alternate versions of something that already exists). One plain version per surface.
4. **Agents do most of the work.** The only obvious manual UI is hand-editing markdown files. Everything else is view-only or done through chat.

## Reviewer checklist

- [ ] No gradients, glows, shadows-for-show, emoji decoration, or generated/illustrative icons (exception: the Liquid Glass rim and sheen on `.g-*` primitives).
- [ ] No filler copy (taglines, marketing text, "✨ magic" labels, empty-state essays).
- [ ] No new buttons, menus, or toggles that aren't needed to expose a feature; no button sprawl.
- [ ] No manual create/edit/delete controls except markdown editing; other actions go through chat.
- [ ] No drag-and-drop, wizards, or form flows where asking the agent would do.
- [ ] No second, fancier variant of an existing view.
- [ ] Uses existing components and theme tokens; no one-off styling.
- [ ] With Liquid Glass on: no new `backdrop-filter` outside `.g-surface` / `.g-edge`; blur layers on screen stay at 3 or fewer.

## Settings shell (S1a)
- Settings is a modal over the app (view `settings` renders a Dialog; the chat stays behind it). Deep link: `navigate('settings:<page>#<row id>')` scrolls, focuses and pulses the row (inset ring, 650 ms, twice).
- Nav column and header use `var(--material-chrome, var(--bg))`; the content panel stays solid. No backdrop blur on the scrim.
- Metrics are tokens in styles.css (`--set-*`): nav 240, content 896, header 48, section title 16/600, row title 14/500, select 160/224, slider 208.
- Every registry row with a settings key and a known default gets a reset icon while it differs; "Restore defaults" (header, with confirm) resets all of them except Safety. Both go through `defaultsDiff` / `resetPatch` in protocol `settings-registry.ts`.
- Nav groups live in `lib/nav.ts` `SETTINGS_GROUPS`. Saves are automatic.
