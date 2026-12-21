import { contrast } from '@boathouse/protocol'

/** NM-003/NM-004: what main reads from macOS and sends to the page. Pure helpers, so the test can fake `getColor` and the accent defaults. */

/** `systemPreferences.getColor` names Electron 45.3.4 knows that the page uses (electron.d.ts); each becomes `--sys-<name>`. */
export const SYSTEM_COLOR_NAMES = ['label', 'secondary-label', 'tertiary-label', 'quaternary-label', 'separator', 'window-background', 'control-background', 'under-page-background', 'selected-content-background', 'unemphasized-selected-content-background', 'selected-text-background', 'selected-text', 'link', 'keyboard-focus-indicator'] as const
export type SystemColorName = (typeof SYSTEM_COLOR_NAMES)[number]

/** `#RRGGBB` or `#RRGGBBAA` -> a CSS colour, or null for anything else (a name that threw, an empty string). Alpha 255 drops to `#RRGGBB`. */
export function cssColor(v: unknown): string | null {
  const m = typeof v === 'string' ? /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(v) : null
  return m ? '#' + m[1]!.toLowerCase() + (m[2] && m[2].toLowerCase() !== 'ff' ? m[2].toLowerCase() : '') : null
}

/** Every name `read` can resolve, as CSS colours; a name that throws or returns junk is left out so the stylesheet fallback (the HIG 2.2 table) stays. */
export function readSystemColors(read: (name: SystemColorName) => string): Partial<Record<SystemColorName, string>> {
  const out: Partial<Record<SystemColorName, string>> = {}
  for (const n of SYSTEM_COLOR_NAMES) { try { const c = cssColor(read(n)); if (c) out[n] = c } catch { /* unknown on this OS */ } }
  return out
}

export const MULTICOLOR_BLUE = '#007aff'

export interface SystemAccent {
  /** controlAccentColor, `#rrggbb`: multicolor and blue are #007aff, graphite is grey. */
  accent: string
  /** Text on the accent fill: white, or ink on a light accent (yellow). */
  fg: '#ffffff' | '#1d1d1f'
  /** The system accent was chosen as graphite: Tabs's accent is grey too. */
  graphite: boolean
  multicolor: boolean
}

/** `AppleAccentColor` default ("" or undefined = multicolor, "-1" graphite) and `getAccentColor()` (RRGGBBAA) -> the accent Tabs draws controls with. */
export function systemAccentFrom(defaultValue: string | undefined | null, accentRgba: string | undefined | null): SystemAccent {
  const multicolor = defaultValue === undefined || defaultValue === null || defaultValue === '' || defaultValue === '4'
  const graphite = defaultValue === '-1'
  const m = /^#?([0-9a-f]{6})/i.exec(accentRgba ?? '')
  const accent = multicolor || !m ? MULTICOLOR_BLUE : '#' + m[1]!.toLowerCase()
  return { accent, fg: contrast('#ffffff', accent) >= 2 ? '#ffffff' : '#1d1d1f', graphite, multicolor }
}

/** NM-059: System Settings > General > Date & Time. `AppleICUForce24HourTime` / `AppleICUForce12HourTime` are boolean user defaults (false when unset): true = 12-hour, false = 24-hour, undefined = the locale decides. */
export function hour12From(force24: boolean | undefined, force12: boolean | undefined): boolean | undefined {
  return force24 ? false : force12 ? true : undefined
}
