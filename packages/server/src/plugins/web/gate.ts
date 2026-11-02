import { registrableDomain } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { domainTrusted, normDomain } from '../../trusted.js'

/** Hosts (a bare registrable domain, or host + path prefix) whose query strings are not treated as a leak channel (search, docs, code, news, jobs). Never user-content suffixes (github.io, vercel.app, ...) or hosts that run owner-less code or take form posts (script/sites/docs-forms/translate.google.com, web.archive.org/save, googleusercontent.com). */
export const BUILTIN_SITES: ReadonlySet<string> = new Set([
  'www.google.com/search', 'news.google.com', 'scholar.google.com', 'bing.com', 'duckduckgo.com', 'brave.com', 'yahoo.com', 'ecosia.org', 'startpage.com', 'kagi.com', 'baidu.com', 'yandex.com',
  'wikipedia.org', 'wikimedia.org', 'wiktionary.org', 'wikidata.org', 'web.archive.org/web/', 'arxiv.org', 'mozilla.org', 'python.org', 'nodejs.org', 'npmjs.com', 'pypi.org',
  'rust-lang.org', 'docs.rs', 'crates.io', 'go.dev', 'golang.org', 'typescriptlang.org', 'reactjs.org', 'react.dev', 'microsoft.com', 'apple.com', 'android.com', 'chrome.com', 'w3.org',
  'stackoverflow.com', 'stackexchange.com', 'superuser.com', 'serverfault.com', 'askubuntu.com',
  'github.com', 'githubusercontent.com', 'gitlab.com', 'bitbucket.org',
  'nytimes.com', 'bbc.com', 'bbc.co.uk', 'reuters.com', 'apnews.com', 'theguardian.com', 'wsj.com', 'bloomberg.com', 'cnn.com', 'npr.org', 'washingtonpost.com', 'ft.com', 'economist.com',
  'techcrunch.com', 'theverge.com', 'arstechnica.com', 'ycombinator.com', 'wired.com', 'cnbc.com',
  'linkedin.com', 'indeed.com', 'glassdoor.com', 'greenhouse.io', 'lever.co', 'ashbyhq.com', 'myworkdayjobs.com', 'workday.com', 'wellfound.com', 'ziprecruiter.com', 'monster.com', 'dice.com',
  'youtube.com', 'reddit.com', 'amazon.com', 'imdb.com', 'weather.gov', 'openai.com', 'anthropic.com', 'cloudflare.com',
])

/** Attacker-controllable endpoints on otherwise familiar domains: a fetch to one in a tainted turn always asks. */
const EXFIL = /^(script|sites|translate)\.google\.com$|(^|\.)googleusercontent\.com$/i
const exfilHost = (u: URL): boolean => EXFIL.test(u.hostname) || (u.hostname === 'docs.google.com' && u.pathname.startsWith('/forms')) || (u.hostname === 'web.archive.org' && u.pathname.startsWith('/save'))
/** Does a registered entry (`host` or `host/path-prefix`) trust this URL? A bare entry covers the host and its subdomains. */
const builtinTrusted = (u: URL): boolean => [...BUILTIN_SITES].some((e) => {
  const i = e.indexOf('/'), host = i < 0 ? e : e.slice(0, i)
  return (u.hostname === host || u.hostname.endsWith(`.${host}`)) && (i < 0 || u.pathname.startsWith(e.slice(i)))
})
/** Two or more plain 4+ letter words joined by _ or -: a readable page slug, not a token. */
const slug = (m: string): boolean => m.split(/[_-]/).filter((w) => /^[A-Za-z]{4,}$/.test(w)).length >= 2
/** A hostname label or path segment that looks like a secret: key prefix, hex or mixed base64 run, or personal info. */
const tokenish = (s: string): boolean => /^(sk-|AKIA)/i.test(s) || (s.match(/[0-9a-f]{16,}/gi) ?? []).some((h) => /[a-f]/i.test(h)) || (s.match(/[A-Za-z0-9+/_-]{20,}/g) ?? []).some((m) => /[A-Z]/.test(m) && /[a-z]/.test(m) && /\d/.test(m) && !slug(m)) || pii(s)

const TRACKING = /^(utm_.*|gclid|dclid|gbraid|wbraid|fbclid|msclkid|yclid|twclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|li_fat_id)$/i
const dec = (s: string): string => { try { return decodeURIComponent(s.replace(/\+/g, ' ')) } catch { return s } }

/** The URL as it is fetched: fragment and tracking params removed (they cannot carry data out). An invalid URL is returned as is. */
export function cleanUrl(url: string): string {
  let u: URL
  try { u = new URL(url) } catch { return url }
  u.hash = ''
  u.search = u.search.slice(1).split('&').filter((p) => p && !TRACKING.test(dec(p.split('=')[0]!))).join('&')
  return u.toString()
}

const EMAIL = /[\w.+%-]+@(?!\d+x\.)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/i
const PHONE = /(?<![\w.+-])(\+\d{1,3}[ .-]?\(?\d{1,4}\)?([ .-]?\d{2,4}){2,4}|\(\d{3}\)\s?\d{3}[-. ]\d{4}|\d{3}[-. ]\d{3}[-. ]\d{4})(?![\w-]|\.\d)/
const SSN = /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/
const CARD = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g
const CARD_PREFIX = /^(4|5[1-5]|222[1-9]|22[3-9]|2[3-6]|27[01]|2720|3[47]|6011|65)/
const luhn = (d: string): boolean => { let n = 0; for (let i = 0; i < d.length; i++) { let x = +d[d.length - 1 - i]!; if (i % 2) { x *= 2; if (x > 9) x -= 9 } n += x } return n % 10 === 0 }
const BARE = /(?<![\w.+-])\+?\d{7,15}(?![\w-]|\.\d)/g
const NANP = /^1?[2-9]\d{9}$/
const PHONE_CTX = /phone|mobile|whatsapp|msisdn|(?<![a-z])(tel|cell|fax|sms|call|text)(?![a-z])/i
/** Does the text contain personal info: an email, a formatted phone number, a bare digit run that is a NANP number or sits after phone wording (phone, mobile, call...), an SSN, or a card number (real prefix, Luhn-valid, not inside a longer digit run)? */
export const pii = (s: string): boolean =>
  EMAIL.test(s) || PHONE.test(s) || SSN.test(s) || (s.match(CARD) ?? []).some((m) => { const d = m.replace(/\D/g, ''); return d.length >= 13 && d.length <= 19 && CARD_PREFIX.test(d) && luhn(d) }) ||
  [...s.matchAll(BARE)].some((m) => NANP.test(m[0].replace('+', '')) || PHONE_CTX.test(s.slice(Math.max(0, m.index - 30), m.index)))

/** Query decoding: '+' is a space, except a leading '+' before a digit (a phone number's plus). */
const qdec = (s: string): string => { try { return decodeURIComponent(s.replace(/\+(?!\d)|(?<!^)\+/g, ' ')) } catch { return s } }
const pdec = (s: string): string => { try { return decodeURIComponent(s) } catch { return s } }
/** The decoded places a URL can carry data: each path segment (with '+' literal and as a space), and each query key, value and `key=value` (tracking params already removed). */
export function urlParts(url: string): string[] {
  try {
    const u = new URL(cleanUrl(url))
    return [...u.pathname.split('/').flatMap((x) => [pdec(x), dec(x)]), ...u.search.slice(1).split('&').filter(Boolean).flatMap((p) => { const i = p.indexOf('='), k = qdec(i < 0 ? p : p.slice(0, i)), v = i < 0 ? '' : qdec(p.slice(i + 1)); return [k, v, `${k}=${v}`] })]
  } catch { return [url] }
}

const TRIVIAL_WORDS = new Set(['true', 'false', 'yes', 'no', 'on', 'off', 'asc', 'desc', 'all', 'new', 'top', 'hot', 'en', 'json'])
const TRIVIAL_KEYS = new Set(['ref', 'ref_src', 'source', 'src', 'lang', 'hl', 'locale'])
const trivial = (k: string, v: string): boolean => !v || /^\d{1,4}$/.test(v) || TRIVIAL_WORDS.has(v.toLowerCase()) || (TRIVIAL_KEYS.has(k.toLowerCase()) && /^[a-z0-9_-]{1,16}$/i.test(v))

const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
function entropy(s: string): number {
  const n = new Map<string, number>()
  for (const c of s) n.set(c, (n.get(c) ?? 0) + 1)
  return -[...n.values()].reduce((a, k) => a + (k / s.length) * Math.log2(k / s.length), 0)
}
/** Does this key or value look like it carries data (long, encoded, a link, or text from the turn's content)? */
export function suspicious(s: string, nseen: string | undefined): boolean {
  if (s.length > 64 || /:\/\/|^\/\/|^www\./i.test(s) || /[\u0000-\u001f\u007f]/.test(s)) return true
  if (/[0-9a-f]{16,}/i.test(s)) return true
  for (const m of s.match(/[A-Za-z0-9+/_-]{20,}/g) ?? []) if (/[A-Z]/.test(m) && /[a-z]/.test(m) && /\d/.test(m)) return true
  if (s.split(/\s+/).some((w) => w.length >= 16 && entropy(w) >= 3.5)) return true
  const n = norm(s)
  return !!nseen && n.length >= 6 && nseen.includes(n)
}

/**
 * Should a local fetch in a tainted turn ask the owner? Query values, path segments and hostname labels can carry data out of a GET we control.
 * ponytail: path/host check is token-shaped only (keys, hex, mixed base64, pii), so a short plain-word leak in a path passes (ceiling); upgrade path: the `suspicious` content check on segments for unknown hosts.
 */
export function fetchNeedsAsk(url: string, o: { seen?: string }): boolean {
  let u: URL
  try { u = new URL(url) } catch { return true }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return true
  if (exfilHost(u) || [...u.hostname.split('.'), ...urlParts(url).slice(0, u.pathname.split('/').length * 2)].some(tokenish)) return true
  const clean = cleanUrl(url)
  const q = [...new URL(clean).searchParams]
  if (!q.length) return false
  // A link that appears verbatim in the content was written by its author: its values prove nothing about this turn's private data.
  const nseen = o.seen && !o.seen.includes(clean) && !o.seen.includes(url.split('#')[0]!) ? norm(o.seen) : undefined
  for (const [k, v] of q) if (k.length > 24 || !/^[a-z0-9_.\-[\]]+$/i.test(k) || suspicious(k, nseen) || suspicious(v, nseen)) return true
  if (builtinTrusted(u)) return false
  return !q.every(([k, v]) => trivial(k, v))
}

/** A trusted-site URL: http(s), no credentials, host in the owner's list. */
export const trustedUrl = (url: string, list: readonly string[]): boolean => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && !u.username && !u.password && domainTrusted(u.hostname, list) } catch { return false } }

/** The owner's trusted domains (Settings; shared with web_search and Chrome). */
export const getSites = (ctx: Ctx): string[] => ctx.settings.get().trustedDomains
export const addSite = (ctx: Ctx, site: string): void => { const d = normDomain(site); if (d && !getSites(ctx).includes(d)) ctx.settings.put({ trustedDomains: [...getSites(ctx), d] }) }

/** Registrable domain of an http(s) URL, for the "Always allow" button. */
export function siteOfUrl(url: string): string | undefined {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) && u.hostname ? registrableDomain(u.hostname) : undefined } catch { return undefined }
}

/** web_search asks once per chat, then runs. ponytail: in memory, so a restart asks again. */
export const searchChats = new Set<string>()
