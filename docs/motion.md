# Motion

Variables live in `packages/desktop/src/renderer/src/motion.css`, which loads after `styles.css` (whose motion values are only fallbacks). CSS transitions, `@starting-style`, `linear()` springs, and WAAPI for the JS-driven moves (read the variables through `motionToken` / `motionMs` in `lib/motion.ts`, since WAAPI cannot read `var()`). No animation library is used directly.

## Rules

- Every animation has a purpose: showing where something came from, confirming a change, or softening a jump. Otherwise none.
- At most 200ms for things used often, 300ms for big surfaces. Ease out in, faster out. Never `ease-in` except the two panel exits.
- Only `transform`, `translate`, `scale` and `opacity`. The one exception is `grid-template-rows` for a disclosure or a settled card folding away. No layout animation of long lists (the row mover stops above 40 rows).
- Interruptible: transitions where something can be toggled twice; nothing waits for an animation to end.
- Nothing delays typing or a click: closing surfaces unmount at once, and what lingers is click-through.
- Keyboard changes do not animate (`html[data-input='key']`, `keyDriven()`). The sidebar, the Stage and a tab's page keep their short slide or fade from the keyboard: it shows where a persistent thing went.
- Nothing moves on first paint (`html[data-still]`, lifted by the first key or click).
- **Never switch an animation off with `animation: none` under a state that can flip back** (input mode, a data attribute): giving it back replays it. Set `--view-from` / `--view-scale` / `--view-rise` instead.
- **Coming back replays nothing.** A hidden view is `display: none`, which restarts its animations and `@starting-style` transitions when it returns. As it hides, `markShown` (`components/KeepAlive.tsx`) puts `data-shown` on everything in it that has an entrance, and `motion.css` leaves those still. New entrance inside a chat, page or Stage tab: add its selector to that list (`ENTERS`), and `:not([data-shown])` to its `@starting-style`; `src/test/motionCss.test.ts` fails if one is missing.
- **Nothing waits for focus to appear.** `html.blurred` pauses every animation while another app is in front (a focused web page inside the app does not count). An entrance that starts at opacity 0 would stay invisible, so its selector goes in the exception list in `motion.css`, a library's too (the toasts); the same test fails if one is missing.
- Stepping through find matches or turns jumps, it does not glide: a second press must start from where the first one landed. The row you land on is marked with `flashRow` (`lib/reveal.ts`), one mark at a time.
- Reduce Motion (the system setting) and Panel animations at 0 (`html[data-motion-off]`) are a full stop: nothing moves or fades. Spinners keep turning, and "you landed here" becomes a still outline.
- A button darkens while held. Only icon-only buttons and Send also shrink, to `--press-scale` (NM-013, G-07). Rows, cards, tiles, tabs, menu items, wide buttons, menu triggers and Bots do not move.

## Hover and press

One system for the whole app. Tokens are in `ui/primitives.css`, the shared rules in `ui/hover.css`.

| Token | Dark / light | Use |
| --- | --- | --- |
| `--hv-fill` | text 9% / 6% | A control under the pointer: button, tab, menu item, composer control. |
| `--hv-card` | text 5% / 3.5% | A row or card under the pointer: tool call, Details row, card, table row. |
| `--hl-fill` | as `--hv-fill` | The keyboard highlight. Not cleared on touch. |
| `--hv-edge` | text 22% / 18% | A card's edge under the pointer. |
| `--ui-sel` / `--ui-pr` | 12% / 9% and 14% / 10% | Selected / held. |

- The fill arrives at once and leaves over `--dur-hover` (100ms). Row actions fade in and out the same way, and stay while their menu is open.
- A selected item does not change on hover. Touch (`hover: none`) has no hover fill.
- Rows and cards light up only with `--hv-card` or `--hv-fill`, never another colour (G-18). No layout shift and no cursor change. Inputs get no hover border.
- Icon-only buttons answer with their glyph (180ms, holds while hovered): it grows to 1.1; a gear turns, a plus spins, Send lifts, a chevron or arrow leans its way. Not on disabled, busy, stop or warning icons, and not on keyboard focus.
- Anything that moves on hover or press sits in `@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)` under `html:not([data-motion-off]):not([data-lowfx])`. Keyboard focus shows the ring and highlight at once, with no movement.
- Low effects (`html[data-lowfx]`, `lib/lowFx.ts`): set when there is no graphics card (no WebGL, or SwiftShader, llvmpipe, softpipe). Movement is off; fills, reveals and tooltips stay. `BOATHOUSE_LOWFX=1` or `0` forces it.

## Variables

| Variable | Value | Use |
| --- | --- | --- |
| `--ease-out` (`--ease`) | `cubic-bezier(0.23, 1, 0.32, 1)` | The one UI curve. |
| `--spring-snappy` / `--spring-bouncy` | `linear()`, 0.6% / 4.6% overshoot | Tile morphs and chevrons / the Bot character and rare first-time moments. |
| `--dur-hover` | 100ms | Hover leaving, and colour. |
| `--dur-release` | 120ms | A held icon button coming back. |
| `--dur-snap` / `--dur-pop` | 160ms | Scrims, popovers, menus, the command palette, tabs. |
| `--dur-enter` | 200ms | A sent message, a card, a row, Settings. |
| `--dur-close` | 120ms | A dialog's dim lifting, a disclosure closing, a toast leaving. |
| `--dur-reveal` | 240ms | Content reveals, the Library tile preview. |
| `--dur-spring` | 280ms | View-transition morphs. |
| `--dur-panel` / `--dur-exit` | `--panel-ms` (200ms) / 75% of it | Sidebar and Stage, in and out (Settings > Appearance > Panel animations). |

## What moves

| What | Motion | Time |
| --- | --- | --- |
| Dialog, Quick Look | Fade and scale from 0.98, centred; closing by pointer fades the dim and an empty card (`fadeAway`) | 200ms in, 120ms out |
| Menus and popovers | Fade and scale from 0.96, out of the point of what was clicked (`originFor`); close at once | 160ms |
| Command palette | Fade and scale from 0.98 (pointer only) | 160ms |
| Settings, setup | Fade (Settings also scales from 0.985) | 200ms |
| Tab opens / closes / reorders | New chip rises 8px; closed one fades and shrinks; neighbours slide (FLIP, `lib/stripMotion.ts`) | 160ms |
| Tab page, chat, page | Fade the first time it shows; going back to one that stayed mounted is instant | 160 to 200ms |
| Sidebar, Stage | Slide and fade | 200ms in, 150ms out |
| Sent or arriving message | Rises 6px and fades in | 200ms |
| Approval card | Rises 6px in. Answered, it keeps its look and folds away as one piece, with the gap under it (`lib/leavingCards.ts`); so do suggestions, choices and messages held before sending | 200ms |
| Disclosure (`.collapse`) | Rows open and close with a fade | 160ms in, 120ms out |
| Toast | Slides in; a long one grows; fades out | 198ms, 300ms to grow, 120ms out |
| Jump to latest, page chips, Reload and Stop | Fade in, no movement | 160 to 200ms |
| Full view's chat window | Grows out of its tab and back (`clip-path`); clicked again part way, it turns round from where it is | 240ms in, 160ms out |
| Routines list | New row fades in, the rest slide (`useRowMotion`) | 200ms |
| Sidebar Bot added | Rises 6px | 240ms |
| Switch | The knob slides | 100ms |
| Icon button, Send | Glyph answers the pointer; shrinks while held | 180ms / down at once, 120ms back |
| Rail Bot, crew | Leans toward the pointer (never for keyboard focus) | 280ms |
| New tab tiles | Page fades as one; the hover colour leaves softly | 100ms |

Deliberately still: keyboard list selection, menu and dialog content, chat history on open, streamed text (no per-word fade), New tab tiles (no stagger).

Layout changes to tiles go through `withMotion` (`lib/motion.ts`), which calls the View Transitions API when the change came from the pointer. While a view transition runs, the elements taking part do not receive clicks, so keep it to tile moves.

## Libraries (checked 2026-12-25)

**Recommendation: stay on plain CSS and WAAPI.** If a feature needs exit animations or shared-element springs that CSS cannot do (drag with momentum, a sheet you can throw), add [Motion](https://motion.dev/docs/react) as a direct dependency and import it through `LazyMotion` with `m`. It is [MIT](https://github.com/motiondivision/motion/blob/main/LICENSE.md), about 33 kB for `motion`, about 5 kB with `LazyMotion`, 3.3 kB for the WAAPI-only `useAnimate` ([sizes](https://motion.dev/docs/react-reduce-bundle-size)), and animates `transform` and `opacity` [off the main thread](https://motion.dev/docs/performance) (not CSS variables). Version 12 is already in `node_modules` through `sileo` (toasts), so it is not a new download, but it is not declared by this package.

| Library | Licence | Notes |
| --- | --- | --- |
| [Motion](https://motion.dev) | MIT | Best fit for React; actively released. |
| [react-spring](https://github.com/pmndrs/react-spring) | MIT | Maintained (10.x); JS springs, on the main thread. |
| [GSAP](https://gsap.com/community/standard-license/) | Its own no-charge licence, not open source | Free since 2025; timelines we do not need. |
| [AutoAnimate](https://www.npmjs.com/package/@formkit/auto-animate) | MIT | One-line list motion; `useRowMotion` covers our few lists. |
| [Rive](https://rive.app/docs/runtimes/runtime-sizes) | MIT runtime | About 567 kB compressed. Only for a designed character. |
| [Lottie](https://github.com/LottieFiles/dotlottie-web) | MIT | For designer-made clips; we have none. |
| [NumberFlow](https://www.npmjs.com/package/@number-flow/react) | MIT | Rolling digits; our counters change too often to want it. |
| [View Transitions](https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API), `@starting-style`, `linear()` | platform | What we use. See [clicks during a view transition](https://www.bram.us/2025/01/29/view-transitions-page-interactivity/). |

Guidance followed: Apple's [Motion](https://developer.apple.com/design/human-interface-guidelines/motion) page (brief and precise; no added motion on frequent interactions; never make people wait for an animation; changes listed up to 2025-09-09). Keyboard actions do not animate.
