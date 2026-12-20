import type { Settings } from '@boathouse/protocol'
import { localeTag } from '../../../shared/i18n'

/** Settings > Appearance > Time format. Set from the Settings provider on every render, read by every clock the app writes. */
let pref: Settings['timestampFormat'] = 'system'
export const setTimeFormat = (f: Settings['timestampFormat'] | undefined): void => { pref = f === '12h' || f === '24h' ? f : 'system' }
export const timeFormat = (): Settings['timestampFormat'] => pref

/** Intl options with the owner's 12/24-hour pick folded in; 'system' leaves the locale to decide. */
export const withClock = (o: Intl.DateTimeFormatOptions, fmt: Settings['timestampFormat'] = pref): Intl.DateTimeFormatOptions => fmt === 'system' ? o : { ...o, hour12: fmt === '12h' }

const SHORT: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
/** "3:04 PM" or "15:04". */
export const clock = (at: number | Date, o: Intl.DateTimeFormatOptions = SHORT, fmt?: Settings['timestampFormat']): string => new Date(at).toLocaleTimeString(localeTag(), withClock(o, fmt))
/** Date and time together, e.g. a list row's "Oct 26, 3:04 PM". */
export const dateClock = (at: number | Date, o: Intl.DateTimeFormatOptions, fmt?: Settings['timestampFormat']): string => new Date(at).toLocaleString(localeTag(), withClock(o, fmt))
