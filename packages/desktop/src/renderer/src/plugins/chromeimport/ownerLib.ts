import type { OwnerCounts, OwnerProfile, OwnerWant } from '@boathouse/protocol'

/** The pure side of the owner's Chrome import sheet and Settings page: fixed copy, counts as words, and the first-run dismiss. */
export const STAYS_LOCAL = 'Stays on this Mac. Bots never see your passwords or logins unless you hand a page to one.'
export const KEYCHAIN_NOTE = 'macOS will ask for Keychain access to Chrome’s data (cookies and passwords). Choose Allow once if you prefer.'
export const WANTS: { key: keyof OwnerWant; title: string; sub: string; step: string; done: string }[] = [
  { key: 'cookies', title: 'Logins (cookies)', sub: 'Keeps you signed in on your sites', step: 'Reading cookies…', done: 'Read cookies' },
  { key: 'passwords', title: 'Passwords', sub: 'Sealed with your Mac Keychain; filled only when you click the key', step: 'Reading passwords…', done: 'Read passwords' },
  { key: 'bookmarks', title: 'Bookmarks', sub: 'Your favorites bar and the rest', step: 'Reading bookmarks…', done: 'Read bookmarks' },
  { key: 'history', title: 'History (last 90 days)', sub: 'For address suggestions', step: 'Reading history…', done: 'Read history' },
]
export const fmt = (n: number): string => n.toLocaleString('en-US')
export const profileOption = (p: OwnerProfile): string => (p.email ? `${p.name} (${p.email})` : p.name)

/** "Signed in on 214 sites · 388 passwords · 97 bookmarks · 12,400 pages of history" (only what was asked for). */
export const doneLine = (c: OwnerCounts, w: OwnerWant): string =>
  [w.cookies && `Signed in on ${fmt(c.sites)} sites`, w.passwords && `${fmt(c.passwords)} passwords`, w.bookmarks && `${fmt(c.bookmarks)} bookmarks`, w.history && `${fmt(c.history)} pages of history`].filter(Boolean).join(' · ')
export const tiles = (c: OwnerCounts, w: OwnerWant): { n: string; l: string }[] =>
  [w.cookies && { n: fmt(c.sites), l: 'sites signed in' }, w.passwords && { n: fmt(c.passwords), l: 'passwords' }, w.bookmarks && { n: fmt(c.bookmarks), l: 'bookmarks' }, w.history && { n: fmt(c.history), l: 'pages of history' }].filter((x): x is { n: string; l: string } => !!x)
/** The steps the progress list shows: what was asked for, in the fixed order main reads them. */
export const stepsOf = (w: OwnerWant): (typeof WANTS)[number][] => WANTS.filter((x) => w[x.key])

/** First-run card: dismissed once, stays dismissed. */
const FIRST_RUN = 'boathouse.browser.firstrun.dismissed'
type Store = Pick<Storage, 'getItem' | 'setItem'>
export const firstRunDismissed = (st?: Store): boolean => { try { return (st ?? localStorage).getItem(FIRST_RUN) === '1' } catch { return false } }
export const dismissFirstRun = (st?: Store): void => { try { (st ?? localStorage).setItem(FIRST_RUN, '1') } catch { /* private mode: it shows again next time */ } }
