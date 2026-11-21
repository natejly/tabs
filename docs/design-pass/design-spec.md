# Boathouse design spec: tool, not toy

Reference points: Linear, Things, Raycast. Boathouse is a tool people keep open all day.
It should look calm and dense, and every visual element should have a job.
Source of truth: tokens in `packages/desktop/src/renderer/src/styles.css` (`:root`).
Anything not expressible with these tokens is a bug in the component, not a reason for a new token.

## 1. Color
- **One accent.** Used for the primary action, the current selection, focus rings, and links. Nothing else.
  - Dark: `#7c93f0` accent on `#0e0f11` bg. Light: `#3a55c8`. Cream keeps its own single accent.
  - User-picked accents (Appearance) still override `--accent`; nothing may hardcode an accent hue.
- Status colors (`--ok --warn --bad --info`) only mean status. They don't decorate.
- **No gradients** on chrome. That covers purple-blue washes, glows, and gradient text. Gradients are allowed only for a functional fade, such as a scroll-edge mask or skeleton shimmer.
- Surfaces: `--bg` for the window, `--surface` for raised panes, `--surface-2` for inputs and hover. Two levels of elevation, no more.

## 2. Surfaces and borders
- Separate things with **1px hairline borders** (`--border`), not shadows.
- Shadows only on things that float above the page: menus, popovers, modals, toasts, and the floating composer. Use one token, `--shadow-2`. In-flow cards and rows get **no shadow**.
- `--shadow-1` is deprecated and maps to `none`.
- Cards are for objects you can open or act on as a unit. A settings section is a heading followed by rows, without a card around it.

## 3. Shape: two radii
| token | value | used for |
|---|---|---|
| `--radius-sm` | 4px | buttons, inputs, badges, kbd, menu items, chips, thumbnails |
| `--radius-lg` | 8px | cards, panes, menus, popovers, modals, composer |
| `--radius-bubble` | 20px | message bubbles (tail corner `--radius-sm`) |
| `--radius-full` | 999px | only true circles and pills that represent a toggle/switch or avatar dot |

`--radius-md` aliases to `--radius-sm` and `--radius-xl` aliases to `--radius-lg`, so old call sites keep working. Avatars keep their squircle shape (identity, not chrome).

## 4. Type: one face, four sizes
- Font: system SF Pro (`-apple-system`), mono `ui-monospace` for code and keys only.
- Scale: **12 / 13 / 15 / 20** (`--fs-0` meta, `--fs-1` body/UI, `--fs-3` emphasis/section title, `--fs-5` page title).
  - `--fs-00` (11) → 12, `--fs-2` (14) → 13, `--fs-4` (18) → 15 via aliases.
- Weight carries hierarchy, not size: 400 body, 500 labels and controls, 600 titles. No 700+ in chrome.
- No ALL CAPS letter-spaced labels except tiny section eyebrows, and those use `--fs-0`, weight 500, `--text-3`.

## 5. Space: 4px grid
- Every padding, margin, and gap is a multiple of 4 (`--s-1`..`--s-12`). 1px is allowed only for hairlines and 2px only for focus-ring offsets and optical nudges of icons.
- Off-grid values (3, 5, 6, 7, 9, 10, 14px) snap to the nearest multiple of 4: 3→4, 5→4, 6→8 (or 4 in dense rows), 9→8, 10→8 or 12, 14→12 or 16.
- Row height: 32px for list rows, 28px for dense/menu rows, 36px for form controls.

## 6. Icons
- One set: the in-repo `icons.tsx` line icons, 1.5px stroke, 16px default (14px in dense rows).
- No emoji as UI decoration. Emoji appear only where the user or a bot wrote them (messages, reactions, avatars).
- No sparkle / magic-wand / ✨ icons to mean "AI".

## 7. Badges, pills, chips
- One badge size: height 18px, `--fs-0`, weight 500, padding `0 var(--s-1)` (0 4px), `--radius-sm`.
- Use plain muted text for counts and meta before reaching for a badge. A badge marks a status that changes something (Error, Paused, Needs approval). It isn't for tags like "New" or "Beta" sprinkled on features.
- Don't stack more than one badge per row.

## 8. Lists render as lists
- Collections (bots, files, routines, tasks, settings rows) are rows separated by hairlines or spacing, not a grid of cards.
- Row anatomy: leading icon/avatar, title (`--fs-1`/500), muted meta (`--fs-0`/`--text-3`), trailing actions shown on hover/focus.

## 9. Motion
- **≤120ms** (`--dur-1`) for everything: hover, press, open, close. Ease `--ease` (no overshoot).
- `--dur-2`, `--dur-hover`, `--dur-spring` all clamp to 120ms. `--spring` aliases `--ease`. `--lift` is 0: no hover lift.
- Exceptions: skeleton shimmer, streaming dots, voice wave, and spinners. These are progress indicators.
- Respect `prefers-reduced-motion`.

## 10. Copy
- Literal and short. Say what the thing is or what happens.
- No exclamation points. No "Let's…", "Oops", "Awesome", "Magic", or "✨".
- Empty states use one line saying what will appear here, plus at most one action. Example: "No files yet. Files your bots write show up here." with a "New file" button.
- Onboarding steps get a noun-phrase title ("Model provider", "Microphone") and one sentence about what the step changes.
- Buttons are verbs ("Connect", "Save", "Skip"), not "Get started" or "Let's go".
- Errors say what failed and what to do: "Couldn't reach the server. Retry."

## 11. iOS
- Mirror the same tokens where cheap: one accent, 4/8 radii, 4pt spacing, no gradients, same copy strings.

## 12. Guardrails
- `src/test/design-tokens.test.ts` fails on: `linear-gradient`/`radial-gradient` in chrome CSS outside the allow-list, new off-grid `padding|margin|gap` px values in `styles.css`, or transition durations above 120ms.
- Unchanged by this pass: keyboard shortcuts, the mic button, and every existing feature. This pass changes visuals and copy only.
