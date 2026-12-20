# Motion

Tokens live in `packages/desktop/src/renderer/src/motion.css`, which loads after `styles.css` (whose motion values are only fallbacks). No motion library: CSS transitions, `@starting-style`, `linear()` springs, WAAPI for the few JS-driven morphs (read the tokens through `motionToken` / `motionMs` in `lib/motion.ts`, since WAAPI cannot read `var()`).

| Token | Value | Use |
| --- | --- | --- |
| `--ease-out` (`--ease`) | `cubic-bezier(0.23, 1, 0.32, 1)` | The one UI curve: entrances, exits, hover, colour. Never `ease-in`. |
| `--spring-snappy` | `linear()` spring, 0.6% overshoot | Layout morphs (view transitions), disclosures, chevrons, press release. |
| `--spring-bouncy` | `linear()` spring, 4.6% overshoot | The Bot character (rail hover lean) and rare first-time moments only. |
| `--dur-press` / `--dur-btn-press` | `90ms` / `50ms` | Press down. Release is slower (`--dur-btn-release` 220ms): asymmetric on purpose. |
| `--dur-hover` (`--dur-1`) | `140ms` | Hover and colour. |
| `--dur-snap` / `--dur-pop` (`--dur-2`) | `160ms` | Scrims, popovers, chevrons, the plan dock. |
| `--dur-reveal` | `240ms` | Content reveals, Quick Look, the chat drawer opening. |
| `--dur-spring` | `280ms` | View-transition morphs, rail avatar hover. |

Rules:

- UI motion stays under 300ms. Character loops and scroll-to flashes are exempt.
- Keyboard-driven changes never animate. `html[data-input='key']` (from `lib/inputMode.ts`) gates CSS; `keyDriven()` gates `withMotion` and WAAPI morphs. Arrow-key list selection never slides.
- Pointer-opened popovers scale from their trigger (`transform-origin` toward it, from `scale: 0.96`), never from `scale(0)`.
- Reduced motion keeps fades and spinners and drops movement. `styles.css` stops every animation; the fades `motion.css` wants back are re-declared with `!important` in its reduce block.
- Animate `transform`, `translate`, `scale` and `opacity`. Width, height and margins only where a grid-rows disclosure needs it (`Collapse`).

Layout changes go through `withMotion` (`packages/desktop/src/renderer/src/lib/motion.ts`). That calls the View Transitions API, which is the platform version of a Framer Motion `layout` / `layoutId` animation: the tile's `view-transition-name` is stable, so the same tile springs when it moves, grows, shrinks, or becomes a chip. The rest of the window is not cross-faded. The drag ghost is `.tile-drop-preview` (dashed accent, half of the hovered edge). The tile under the pointer gets `.drop-target`.

Chrome hover does not lift: colour and background only, `--dur-hover`. Presses sink 1px on `translate` (or `scale` 0.94–0.985 on tiles and cards) so they compose with other transforms.

`withMotion` applies the update immediately under reduced motion or when the change came from the keyboard.

Liquid Glass (`html.glass`): the `.g-round` hover and press transitions use the same hover and release tokens and are off under Reduce Motion.
