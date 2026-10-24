# Motion

Tiles use two springs. Durations are the time to arrive, the same way Apple describes a spring in [WWDC23 session 10158](https://developer.apple.com/videos/play/wwdc2023/10158/): pick the duration first, then a little bounce. Bounce around 0.15 feels brisk. Bounce 0 is the smooth spring with no overshoot. These curves are the CSS stand-in (no motion library). A real spring's settle time is longer than the moment it first reaches the target.

| Token | Value | Use |
| --- | --- | --- |
| `--spring` | `cubic-bezier(0.22, 1.15, 0.36, 1)` | Layout. Small overshoot, about a 0.15 bounce. |
| `--spring-soft` | `cubic-bezier(0.32, 0.72, 0, 1)` | Hover, close-button press, drag preview following the pointer. No overshoot. |
| `--dur-spring` | `480ms` | Tile appear, move, resize, close. |
| `--dur-hover` | `160ms` | Hover lift and the close button's color. |
| `--dur-2` | `200ms` | Drag-preview position. Short so it keeps up with the pointer. |
| `--dur-1` | `120ms` | Preview fade. |
| `--lift` | `-2px` | Tile and minimized-chip hover. |

Layout changes go through `withMotion` (`packages/desktop/src/renderer/src/lib/motion.ts`). That calls the View Transitions API, which is the platform version of a Framer Motion `layout` / `layoutId` animation: the tile's `view-transition-name` is stable, so the same tile springs when it moves, grows, shrinks, or becomes a chip. The rest of the window is not cross-faded. The drag ghost is `.tile-drop-preview` (dashed accent, half of the hovered edge). The tile under the pointer gets `.drop-target`.

Hover is the Arc / Linear kind of thing: a 2px lift, a soft shadow, about 160ms, no bounce. The close control uses the same timing and scales to 1.06.

`prefers-reduced-motion: reduce` turns transitions and view transitions off, and hover does not move. `withMotion` applies the update immediately in that case.
