import { UI_LANGUAGES, type UiLanguage } from '@boathouse/protocol'
import { forPlatform } from './platformWords'

/**
 * Interface language. English is the source: the source text IS the message key (`t('Chat width')`), so a missing translation shows English and code reads as it renders.
 * Pure (no DOM, no electron): the renderer and main share it. Extraction and the ratchet: scripts/i18n.mjs.
 */
export type LocaleId = Exclude<UiLanguage, 'system'>
/** A translated message, or the plural forms of one (keyed by Intl.PluralRules category). */
export type Entry = string | Partial<Record<Intl.LDMLPluralRule, string>>
export type Catalog = Record<string, Entry>
/** An absent value (undefined, false, null) fills in as nothing, so `{ note: ok && 'text' }` never prints "false". */
export type Vars = Record<string, string | number | undefined | false | null>

/** Languages the picker offers, named in themselves. `pseudo` ones are shown only in Dev mode. */
export const LOCALES: readonly { id: LocaleId; name: string; pseudo?: boolean }[] = [
  { id: 'en', name: 'English' },
  { id: 'es', name: 'Español' },
  { id: 'de', name: 'Deutsch' },
  { id: 'fr', name: 'Français' },
  { id: 'ja', name: '日本語' },
  { id: 'ko', name: '한국어' },
  { id: 'pl', name: 'Polski' },
  { id: 'pt-BR', name: 'Português (Brasil)' },
  { id: 'ru', name: 'Русский' },
  { id: 'sv', name: 'Svenska' },
  { id: 'zh-Hans', name: '简体中文' },
  { id: 'en-XA', name: 'Pseudo (accented, longer)', pseudo: true },
]
if (!UI_LANGUAGES.every((l) => l === 'system' || LOCALES.some((x) => x.id === l))) throw new Error('i18n: UI_LANGUAGES and LOCALES disagree')

/** Real translations register here (one file per language, loaded by id). English has none: its text is the key. */
const catalogs = new Map<string, Catalog>()
export const registerCatalog = (id: string, c: Catalog): void => { catalogs.set(id, c) }
export const getCatalog = (id: string): Catalog | undefined => catalogs.get(id)

/** Each catalog is its own chunk, fetched only when that language is chosen, so the default bundle carries none of them. */
const loaders: Record<string, () => Promise<Catalog>> = {
  es: () => import('./i18n-es').then((m) => m.ES),
  de: () => import('./i18n-de').then((m) => m.DE),
  fr: () => import('./i18n-fr').then((m) => m.FR),
  ja: () => import('./i18n-ja').then((m) => m.JA),
  ko: () => import('./i18n-ko').then((m) => m.KO),
  pl: () => import('./i18n-pl').then((m) => m.PL),
  'pt-BR': () => import('./i18n-pt-BR').then((m) => m.PT_BR),
  ru: () => import('./i18n-ru').then((m) => m.RU),
  sv: () => import('./i18n-sv').then((m) => m.SV),
  'zh-Hans': () => import('./i18n-zh-Hans').then((m) => m.ZH_HANS),
}
/** Fetch and register a language's catalog (a no-op for English, the pseudo-locale or one already loaded). Call it before setLocale(id). */
export async function loadLocale(id: string): Promise<void> {
  if (catalogs.has(id) || !loaders[id]) return
  registerCatalog(id, await loaders[id]!())
}

/** `system` becomes the first of the computer's languages that has a catalog (en-GB -> en, pt-PT -> pt-BR, zh-CN -> zh-Hans), else English. The pseudo-locale is never picked from the system. */
export function resolveLocale(pref: string | undefined, system: readonly string[] = []): LocaleId {
  const ids = LOCALES.filter((l) => !l.pseudo).map((l) => l.id)
  const pick = (tag: string): LocaleId | undefined => {
    const lc = tag.toLowerCase(), base = lc.split('-')[0]!
    // Chinese: only the simplified script maps to zh-Hans (not zh-TW, zh-HK or zh-Hant*). Portuguese of any region reads as pt-BR.
    if (base === 'zh') return /^zh(-hans.*|-cn|-sg)?$/.test(lc) ? 'zh-Hans' : undefined
    if (base === 'pt') return 'pt-BR'
    return ids.find((i) => i.toLowerCase() === lc) ?? ids.find((i) => i.toLowerCase() === base)
  }
  if (pref && pref !== 'system') return LOCALES.some((l) => l.id === pref) ? (pref as LocaleId) : 'en'
  for (const tag of system) { const hit = pick(tag); if (hit) return hit }
  return 'en'
}

let current: LocaleId = 'en'
const subs = new Set<() => void>()
export const getLocale = (): LocaleId => current
export function setLocale(id: LocaleId): void { if (id === current) return; current = id; for (const f of [...subs]) f() }
export const subscribeLocale = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f) } }

/** The pseudo-locale: accented letters, ~30% longer, wrapped in brackets, with {placeholders} and <tags> untouched. Clipped or still-English text stands out. */
const ACCENT: Record<string, string> = { a: 'á', b: 'ƀ', c: 'ç', d: 'ð', e: 'é', f: 'ƒ', g: 'ĝ', h: 'ĥ', i: 'í', j: 'ĵ', k: 'ķ', l: 'ĺ', m: 'ɱ', n: 'ñ', o: 'ö', p: 'þ', q: 'ǫ', r: 'ŕ', s: 'š', t: 'ţ', u: 'ü', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž', A: 'Á', B: 'Ɓ', C: 'Ç', D: 'Ð', E: 'É', F: 'Ƒ', G: 'Ĝ', H: 'Ĥ', I: 'Í', J: 'Ĵ', K: 'Ķ', L: 'Ĺ', M: 'Ṁ', N: 'Ñ', O: 'Ö', P: 'Þ', Q: 'Ǫ', R: 'Ŕ', S: 'Š', T: 'Ţ', U: 'Ü', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž' }
export function pseudo(s: string): string {
  let letters = 0
  const body = s.split(/(\{[A-Za-z0-9_]+\}|<\/?[a-z][a-z0-9]*>)/).map((part) => /^(\{[A-Za-z0-9_]+\}|<\/?[a-z][a-z0-9]*>)$/.test(part) ? part : part.replace(/[A-Za-z]/g, (c) => { letters++; return ACCENT[c]! })).join('')
  return `[${body}${'·'.repeat(Math.ceil(letters * 0.3))}]`
}

const fill = (s: string, vars?: Vars): string => vars ? s.replace(/\{([A-Za-z0-9_]+)\}/g, (m, k: string) => (k in vars ? (vars[k] === undefined || vars[k] === false || vars[k] === null ? '' : String(vars[k])) : m)) : s

const lookup = (src: string): Entry | undefined => catalogs.get(current)?.[src]

/** Marks a string for extraction without translating it now: for text built once (menu templates, constants) and translated where it is shown, with t(). */
export const msg = <S extends string>(s: S): S => s

/** Translate English text. `{name}` placeholders take `vars`. Unknown text shows as written. */
export function t(src: string, vars?: Vars): string {
  if (current === 'en-XA') return fill(pseudo(forPlatform(src)), vars)
  const e = lookup(src)
  return fill(forPlatform(typeof e === 'string' ? e : e?.other ?? src), vars)
}

/** A count with plural forms: tn(n, '{n} file', '{n} files'). The English `other` form is the key; `{n}` is the count, formatted for the locale. Other languages add the forms their plural rules need. */
export function tn(n: number, one: string, other: string, vars?: Vars): string {
  const v = { ...vars, n: fmtNumber(n) }
  if (current === 'en-XA') return fill(pseudo(forPlatform(n === 1 ? one : other)), v)
  const e = lookup(other)
  const cat = new Intl.PluralRules(current).select(n)
  const text = typeof e === 'string' ? e : e?.[cat] ?? e?.other ?? (cat === 'one' ? one : other)
  return fill(forPlatform(text), v)
}

/** The locale tag for Intl and toLocale*String. English (and the pseudo-locale) return undefined, so the computer's own regional format (en-GB dates, for one) is kept; other languages return their tag. */
export const localeTag = (): string | undefined => (current === 'en' || current === 'en-XA' ? undefined : current)
/** Numbers and dates in the interface language. */
export const fmtNumber = (n: number, o?: Intl.NumberFormatOptions): string => new Intl.NumberFormat(localeTag(), o).format(n)
export const fmtDate = (d: Date | number, o?: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(localeTag(), o).format(d)
/** Lists in the interface language: fmtList(['a','b','c']) is "a, b, and c" in English, "a, b y c" in Spanish. */
export const fmtList = (items: readonly string[], type: 'conjunction' | 'disjunction' = 'conjunction'): string => new Intl.ListFormat(localeTag(), { style: 'long', type }).format(items)
/** Relative times in the interface language: fmtRelative(-3, 'day') is "3 days ago". */
export const fmtRelative = (n: number, unit: Intl.RelativeTimeFormatUnit): string => new Intl.RelativeTimeFormat(localeTag(), { numeric: 'auto' }).format(n, unit)
