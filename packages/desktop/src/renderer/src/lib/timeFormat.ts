import type { Settings } from '@boathouse/protocol'
import { localeTag as uiLocale } from '../../../shared/i18n'

/** Settings > Appearance > Time format. Set from the Settings provider on every render, read by every clock the app writes. */
let pref: Settings['timestampFormat'] = 'system'
export const setTimeFormat = (f: Settings['timestampFormat'] | undefined): void => { pref = f === '12h' || f === '24h' ? f : 'system' }
export const timeFormat = (): Settings['timestampFormat'] => pref

/** NM-059: System Settings > General > Date & Time, sent by main (systemPrefs.ts). undefined = the locale decides. 'system' follows it; '12h' and '24h' override it. */
let sys12: boolean | undefined
/** Bumped whenever the system hour12 or locale actually changes; the app provider subscribes so times already on screen are redrawn. */
let sysVersion = 0
const sysSubs = new Set<() => void>()
export const subscribeSystemTime = (f: () => void): (() => void) => { sysSubs.add(f); return () => { sysSubs.delete(f) } }
export const systemTimeVersion = (): number => sysVersion
const bump = (): void => { sysVersion++; for (const f of [...sysSubs]) f() }
export const setSystemHour12 = (h: boolean | undefined): void => { const n = typeof h === 'boolean' ? h : undefined; if (n === sys12) return; sys12 = n; bump() }
/** NM-059: the system's own language-and-region tag (main: app.getPreferredSystemLanguages()). Used when the interface language is English, which otherwise leaves Intl on Chromium's locale. */
let sysLocale: string | undefined
export const setSystemLocale = (l: string | undefined): void => { const n = l && /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(l) ? l : undefined; if (n === sysLocale) return; sysLocale = n; bump() }
const localeTag = (): string | undefined => uiLocale() ?? sysLocale

/** The 12-hour answer for a format pick: true, false, or undefined when the locale decides. */
export const hour12Of = (fmt: Settings['timestampFormat'] = pref, sys: boolean | undefined = sys12): boolean | undefined => fmt === '12h' ? true : fmt === '24h' ? false : sys

/** Intl options with the owner's 12/24-hour pick (or the system's) folded in. */
export const withClock = (o: Intl.DateTimeFormatOptions, fmt: Settings['timestampFormat'] = pref, sys: boolean | undefined = sys12): Intl.DateTimeFormatOptions => {
  const h = hour12Of(fmt, sys)
  return h === undefined ? o : { ...o, hour12: h }
}

const SHORT: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
/** "3:04 PM" or "15:04". */
export const clock = (at: number | string | Date, o: Intl.DateTimeFormatOptions = SHORT, fmt?: Settings['timestampFormat']): string => new Date(at).toLocaleTimeString(localeTag(), withClock(o, fmt))
/** Date and time together, e.g. a list row's "Oct 26, 3:04 PM". */
export const dateClock = (at: number | string | Date, o: Intl.DateTimeFormatOptions, fmt?: Settings['timestampFormat']): string => new Date(at).toLocaleString(localeTag(), withClock(o, fmt))
/** A date alone (no clock), in the interface language: the one place a day is written. */
export const dayText = (at: number | string | Date, o?: Intl.DateTimeFormatOptions): string => new Date(at).toLocaleDateString(localeTag(), o)
/** The computer's time zone (a lookup, not a display). */
export const localZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
