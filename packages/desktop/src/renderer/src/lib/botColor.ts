import { contrast, MATE_COLORS, mateFor, THEMES, type MateColor } from '@boathouse/protocol'
import { BLACK, INK_0, WHITE } from './artColors'

/*
 * Per-Bot color. `botStyle(...)` returns CSS custom properties; put them on `.app` (App.tsx does, from the selected Bot) or inline on
 * any element that shows another Bot (rail tile, editor preview) together with className="bot-scope".
 *
 *   --bot           the Bot's Crewmate color: fills (Send, Approve, dots, count bubble), halo and ring backgrounds
 *   --bot-contrast  text/icon on a --bot fill (>= 4.5:1; ink #0b0b10, or white if the color is dark)
 *   --bot-tint      22% of --bot: halo / selected fill
 *   --bot-ring      40% of --bot: 2-3px focus and selection rings (decoration, pair with a neutral control border)
 *   --bot-strong    --bot nudged toward the text color until >= 3:1 on every theme surface of the current light/dark base:
 *                   use for lines or glyphs that carry meaning on a panel (tab underline, context ring, composer ring stroke)
 */
const INK = INK_0
const HEX = /^#[0-9a-f]{6}$/i
const rgb = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const hex = (c: number[]): string => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
/** `c` mixed toward `to` by t (0..1). */
const mixTo = (c: string, to: string, t: number): string => { const a = rgb(c), b = rgb(to); return hex(a.map((v, i) => v + (b[i]! - v) * t)) }

/** Surfaces a Bot-colored stroke can land on, per base: every theme's bg, surface and surface2. */
const SURFACES = (base: 'dark' | 'light'): string[] => THEMES.filter((t) => t.base === base).flatMap((t) => [t.t.bg, t.t.surface, t.t.surface2])

/** `color`, shifted toward white (dark base) or black (light base) in 4% steps until it reaches 3:1 on every surface of that base. */
export function strongFor(color: string, base: 'dark' | 'light'): string {
  const surfaces = SURFACES(base), to = base === 'dark' ? WHITE : BLACK
  for (let t = 0; t <= 1.0001; t += 0.04) {
    const c = mixTo(color, to, Math.min(t, 1))
    if (surfaces.every((s) => contrast(c, s) >= 3)) return c
  }
  return to
}
export const contrastOn = (color: string): string => (contrast(INK, color) >= contrast(WHITE, color) ? INK : WHITE)

export function botStyle(color: string): Record<string, string> {
  const c = HEX.test(color) ? color : MATE_COLORS.lavender
  const a = (p: number) => `color-mix(in srgb, ${c} ${p}%, transparent)`
  return { '--bot': c, '--bot-contrast': contrastOn(c), '--bot-tint': a(22), '--bot-ring': a(40), '--bot-strong-d': strongFor(c, 'dark'), '--bot-strong-l': strongFor(c, 'light') }
}

/** A Bot's Crewmate color as hex (the stored look, else the one derived from its id). */
export const botColorOf = (bot?: { id?: string; avatar?: unknown; isMain?: boolean }): string =>
  MATE_COLORS[(bot ? mateFor(bot.id, bot.avatar, bot.isMain).color : 'lavender') as MateColor]

/** CSS vars for a Bot, ready for style={}. Without a Bot: the lavender default. */
export const botStyleOf = (bot?: { id?: string; avatar?: unknown; isMain?: boolean }): Record<string, string> => botStyle(botColorOf(bot))
