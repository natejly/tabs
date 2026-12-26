import type { OwnerCounts, OwnerProfile, OwnerSource, OwnerWant } from '@boathouse/protocol'
import { localeTag } from '../../../../shared/i18n'

/** The pure side of the owner's Chrome import sheet and Settings page: fixed copy, counts as words. */
const PLATFORM = typeof window !== 'undefined' ? window.desktop?.environment?.platform : undefined
export const LINUX = PLATFORM === 'linux'
export const WINDOWS = PLATFORM === 'win32'
export const STAYS_LOCAL = 'Stays on this computer. Bots never see your passwords or logins unless you hand a page to one.'
export const WANTS: { key: keyof OwnerWant; title: string; sub: string; step: string; done: string }[] = [
  { key: 'cookies', title: 'Sign-ins (cookies)', sub: 'Keeps you signed in on your sites', step: 'Reading cookies…', done: 'Read cookies' },
  { key: 'passwords', title: 'Passwords', sub: `Sealed with your ${LINUX ? 'system keyring' : 'Keychain'}; filled on matching sign-in pages, never for Bots`, step: 'Reading passwords…', done: 'Read passwords' },
  { key: 'bookmarks', title: 'Bookmarks', sub: 'Your favorites bar and the rest', step: 'Reading bookmarks…', done: 'Read bookmarks' },
  { key: 'history', title: 'History (last 90 days)', sub: 'For address suggestions', step: 'Reading history…', done: 'Read history' },
]
/** What the sheet opens with. Passwords are on: they stay sealed in main and fill only for the owner. With no system keyring they start off (ChromeImportSheet). */
export const DEFAULT_WANT: OwnerWant = { cookies: true, passwords: true, bookmarks: true, history: true }
export const SECRET_WANTS: (keyof OwnerWant)[] = ['cookies', 'passwords']
export const fmt = (n: number): string => n.toLocaleString(localeTag())
export const profileOption = (p: OwnerProfile): string => (p.email ? `${p.name} (${p.email})` : p.name)

/** "Signed in on 214 sites · 388 passwords · 97 bookmarks · 12,400 pages of history" (only what was asked for). */
export const doneLine = (c: OwnerCounts, w: OwnerWant): string =>
  [w.cookies && `Signed in on ${fmt(c.sites)} sites`, w.passwords && `${fmt(c.passwords)} passwords`, w.bookmarks && `${fmt(c.bookmarks)} bookmarks`, w.history && `${fmt(c.history)} pages of history`].filter(Boolean).join(' · ')
export const tiles = (c: OwnerCounts, w: OwnerWant): { n: string; l: string }[] =>
  [w.cookies && { n: fmt(c.sites), l: 'sites signed in' }, w.passwords && { n: fmt(c.passwords), l: 'passwords' }, w.bookmarks && { n: fmt(c.bookmarks), l: 'bookmarks' }, w.history && { n: fmt(c.history), l: 'pages of history' }].filter((x): x is { n: string; l: string } => !!x)
/** The steps the progress list shows: what was asked for, in the fixed order main reads them. */
export const stepsOf = (w: OwnerWant): (typeof WANTS)[number][] => WANTS.filter((x) => w[x.key])

/** Firefox, Zen and Safari bring cookies only. */
export const COOKIES_ONLY: OwnerWant = { cookies: true, passwords: false, bookmarks: false, history: false }
/** What the system will show for this browser: a Keychain or keyring prompt (Chromium family), Full Disk Access (Safari) or nothing (Firefox, Zen). */
export const sourceNote = (s: OwnerSource, linux = LINUX, windows = WINDOWS): string =>
  windows ? (s.engine === 'chromium' ? `On Windows, ${s.name} locks sign-ins and passwords so only ${s.name} can read them, so only bookmarks and history come over.` : `Only cookies come over, and not from containers or private windows.`)
    : linux ? (s.engine === 'chromium' ? `Your system keyring may ask to be unlocked so ${s.name}’s key can be read (cookies and passwords). Reading it needs the secret-tool program (on Ubuntu: sudo apt install libsecret-tools); without it, only what was saved without a keyring comes over. Quit ${s.name} first if the import finds nothing.` : `${s.name} keeps cookies unencrypted, so nothing is asked. Only cookies come over, and not from containers or private windows.`)
    : s.engine === 'chromium' ? `macOS will ask for Keychain access to ${s.name}’s data (cookies and passwords). Choose Allow once if you prefer. Quit ${s.name} first if the import finds nothing.`
    : s.engine === 'safari' ? 'Safari’s cookies are protected by macOS: Tabs needs Full Disk Access (System Settings > Privacy & Security). Only cookies come over.'
      : `${s.name} keeps cookies unencrypted, so macOS asks nothing. Only cookies come over, and not from containers or private windows.`
