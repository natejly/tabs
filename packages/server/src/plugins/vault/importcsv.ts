import { parseCsv } from '@boathouse/protocol/csv'
import { registrableDomain } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { hostMatches, sitesOf } from './resolve.js'
import { fieldsOf, hintFor, isSite, MAX_SECRETS, MAX_VALUE, secrets, SLUG, upsert } from './store.js'

/**
 * Logins from a password manager's CSV export (Chrome, 1Password, Bitwarden, LastPass, iCloud Keychain, and others with the same columns).
 * The request body is parsed in memory and dropped: nothing is written to disk or kept between the preview and the import (the app sends the file again).
 * Every error is a fixed sentence, because a parser's own message could quote the file. Notes and one-time codes are ignored: a note can hold a recovery code, and a Bot reads a secret's note.
 */
export const MAX_FILE = 5 * 1024 * 1024
const MAX_ROWS = 5000
const MAX_CELL = 4000 // of the website cell; a real one is far shorter
const COLS = {
  url: ['url', 'login_uri', 'website', 'web site'],
  username: ['username', 'login_username', 'login name'],
  password: ['password', 'login_password'],
  title: ['title', 'name', 'account'],
  archived: ['archived'],
}
const NOT_EXPORT = 'This does not look like a password export. Its first row must name the columns, with one for the URL and one for the password.'
const TOO_MANY = `That file has more than ${MAX_ROWS} rows. Split it and import the parts.`
const CUT = 'This file is cut off or damaged: a quoted value is never closed. Export it again.'

interface Row { i: number; hosts: string[]; title: string; username: string; password: string }
/** A login this file adds. `i` names it in the import request; `fields` never leaves this module except into the vault. */
interface NewLogin { i: number; hosts: string[]; name: string; common: boolean; /** The file has another password for this account. */ clash: boolean; /** The password may not be what the site knows (see `decoded`). */ coded: boolean; fields: { username: string; password: string } }
export interface CsvPreview { logins: { i: number; /** Every site it could be typed into (a whole site's www. twin is left out). */ sites: string[]; name: string; username: string; common?: true; clash?: true; coded?: true }[]; duplicates: number; /** Saved logins whose password differs in the file. */ changed: string[]; skipped: number; archived: number; room: number; /** Not UTF-8, so accented letters are a guess. */ guessed?: true }

/** Managers write UTF-8. A file saved again by a spreadsheet may be UTF-16 (it has a BOM) or Windows-1252. TextDecoder drops the BOM. */
function decode(b: Uint8Array): { text: string; guessed: boolean } {
  const enc = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8'
  try { return { text: new TextDecoder(enc, { fatal: true }).decode(b), guessed: false } } catch { return { text: new TextDecoder('windows-1252').decode(b), guessed: true } }
}

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i
/** An address without its https://. A page such as "1.html" is not one. */
const BARE = /^(?:(?:[^\s,/?#:@.]+\.)+(?!(?:x?html?|php|aspx?|jsp|cfm|cgi|pdf)(?![\p{L}\p{N}-]))\p{L}[\p{L}\p{N}-]*|\d+(?:\.\d+){3})(?::\d+)?(?=[/?#]|$)/iu
/** Bitwarden joins addresses with commas, each with or without its https://. No host has a comma in it, so one always ends an address up to its first /. After that it may be part of the path, and only what reads as an address starts a new one. */
function addresses(s: string): string[] {
  const out: string[] = []
  for (const x of s.split(/,|\s+(?=[a-z][a-z0-9+.-]*:\/\/)/i).map((p) => p.trim())) {
    if (out.length && /[/?#]/.test(out.at(-1)!.replace(SCHEME, '')) && !SCHEME.test(x) && !BARE.test(x)) out[out.length - 1] += `,${x}`
    else out.push(x)
  }
  return out
}
/**
 * The web hosts in a website cell, as written. An app (android://), a word or an empty cell has none.
 * Only Bitwarden (`many`) puts several addresses in one cell. In other files, and after a ? or #, what looks like another address is part of the first one (an OAuth scope, a crafted link), and the password must not be allowed there.
 */
function hostsOf(cell: string, many: boolean): string[] {
  const s = cell.slice(0, MAX_CELL).trim()
  const parts = many ? addresses(s) : s.split(s.includes('://') ? /[\s,]+(?=[a-z][a-z0-9+.-]*:\/\/)/i : /[\s,]+/).slice(0, 1)
  const query = parts.findIndex((p) => /[?#]/.test(p))
  const hosts = parts.slice(0, query < 0 ? parts.length : query + 1).flatMap((p) => {
    if (!SCHEME.test(p) && !p.includes('.')) return []
    try { const u = new URL(SCHEME.test(p) ? p : `https://${p}`); return /^https?:$/.test(u.protocol) && isSite(u.hostname) ? [u.hostname] : [] } catch { return [] }
  })
  return [...new Set(hosts)].slice(0, 20)
}
const bare = (h: string): string => h.replace(/^www\./, '')
/** Where the login may be typed: each host, and for a whole site its www. twin too. */
const sitesFor = (hosts: string[]): string[] => [...new Set(hosts.flatMap((h) => (registrableDomain(h) === bare(h) && h.includes('.') && !/\d$/.test(h) && isSite(`www.${bare(h)}`) ? [bare(h), `www.${bare(h)}`] : [h])))]

function rowsOf(bytes: Uint8Array): { rows: Row[]; skipped: number; archived: number; guessed: boolean } {
  const d = decode(bytes)
  const text = d.text.trimStart()
  const first = text.slice(0, MAX_CELL).split(/[\r\n]/, 1)[0]!
  // A spreadsheet in some regions saves with semicolons or tabs.
  for (const delim of [',', ';', '\t']) {
    const head = (parseCsv(first, delim)[0] ?? []).map((h) => h.trim().toLowerCase())
    const at = (k: keyof typeof COLS) => head.findIndex((h) => COLS[k].includes(h))
    const [url, username, password, title, old] = [at('url'), at('username'), at('password'), at('title'), at('archived')]
    if (url < 0 || password < 0) continue
    const named = head.reduce((n, h, i) => (h ? i + 1 : n), 0)
    // An unquoted comma moves the cells along, so the password cannot be trusted. It shows as text past the last named column, or as an extra cell when columns follow the password (when none do, it is only a line that ends in a comma).
    const shifted = (c: string[]) => c.slice(named).some(Boolean) || (c.length > head.length && password < named - 1)
    let body: string[][]
    try { body = parseCsv(text, delim, true).slice(1) } catch { throw new HttpError(400, CUT) }
    if (body.length > MAX_ROWS) throw new HttpError(400, TOO_MANY)
    const rows: Row[] = []
    let skipped = 0, archived = 0
    body.forEach((c, i) => {
      if (c.every((x) => !x.trim())) return
      if (!shifted(c) && /^true$/i.test(c[old] ?? '')) { archived++; return }
      const r = { i, hosts: hostsOf(c[url] ?? '', head[url] === 'login_uri'), title: c[title] ?? '', username: c[username] ?? '', password: c[password] ?? '' }
      if (shifted(c) || !r.password || !r.hosts.length || Buffer.byteLength(JSON.stringify({ username: r.username, password: r.password })) > MAX_VALUE) skipped++
      else rows.push(r)
    })
    return { rows, skipped, archived, guessed: d.guessed }
  }
  throw new HttpError(400, NOT_EXPORT)
}

const slug = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
const EMAIL = /[\p{L}\p{M}\p{N}._%+'-]+@[\p{L}\p{M}\p{N}.-]+/gu
const MAX_TITLE = 300
/** Whether a name gives the password away, compared as names are written (no case, accents or separators). A password under 4 characters is in many words by chance, so only the whole name counts. */
function tells(name: string, password: string): boolean {
  const [n, p] = [name, password].map((s) => slug(s).replace(/[-_]/g, '')) as [string, string]
  return !!p && (n === p || (p.length > 3 && n.includes(p)))
}
/** The name a Bot sees: the entry's title, else its site. Never with the password in it, nor an address (iCloud Keychain titles read "github.com (me@example.com)"). */
function nameFor(r: Row, taken: Set<string>): string {
  const user = r.username.toLowerCase()
  const title = r.title.length > MAX_TITLE ? '' : slug(r.title.replace(EMAIL, ' ').toLowerCase().split(`(${user})`).join(' '))
  const shown = user.includes('@') && slug(user) && title.includes(slug(user))
  const base = [shown ? '' : title, slug(bare(r.hosts[0]!)), 'login', 'entry'].find((s) => s && !tells(s, r.password))!.slice(0, 40)
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base.slice(0, 35)}-${n}`
    if (!taken.has(name) && !tells(name, r.password)) { taken.add(name); return name }
  }
}
/**
 * Whether this password could turn up in ordinary text. A saved password is hidden wherever it appears, so that text would be hidden too.
 * That is a short one, words and numbers with any punctuation (a name, a date, a phrase), an address, or part of a username or site in `known`. Four or more longer words are a passphrase.
 */
function isCommon(pw: string, known: string): boolean {
  if (pw.length < 8 || known.includes(pw.toLowerCase()) || /^[^\s@]+@[^\s@]+\.\p{L}{2,}$/u.test(pw)) return true
  const parts = pw.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  const word = (w: string) => /^[\p{L}\p{M}]+$/u.test(w) && (w.length <= 12 || !/\p{Ll}\p{Lu}/u.test(w))
  return parts.every((w) => /^\p{N}+$/u.test(w) || word(w)) && parts.filter((w) => w.length > 3 && word(w)).length < 4
}

const CODES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#039': "'" }
/** LastPass is known to write &, < and > as HTML codes in its export, so "a&amp;b" may stand for "a&b". A password can also really hold one, so it is never changed: it is marked, and the owner decides. */
const decoded = (pw: string): string => pw.replace(/&(amp|lt|gt|quot|#0?39);/gi, (_m, c: string) => CODES[c.toLowerCase()]!)

/** What the file would add. An account's site that is already saved, or came earlier in the file, is left out; a row with no other site is a duplicate. */
async function read(ctx: Ctx, bytes: Uint8Array): Promise<{ logins: NewLogin[] } & Omit<CsvPreview, 'logins'>> {
  const { rows, skipped, archived, guessed } = rowsOf(bytes)
  const all = secrets(ctx).list()
  const low = (s = '') => s.trim().toLowerCase()
  const saved: { name: string; sites: string[]; username?: string; password?: string }[] = []
  for (const s of all) {
    if (s.kind !== 'login') continue
    try { const { username, password } = fieldsOf(ctx, s); saved.push({ name: s.name, sites: await sitesOf(ctx, s), username, password }) } catch { /* unreadable: cannot be compared */ }
  }
  const known = [...rows.flatMap((r) => [r.username, ...r.hosts]), ...saved.map((x) => x.username ?? '')].join('\n').toLowerCase()
  const taken = new Set(all.map((s) => s.name)), changed = new Set<string>(), logins: NewLogin[] = []
  const seen = new Map<string, Map<string, NewLogin>>() // site and username -> the logins of this file, by password
  let duplicates = 0
  for (const r of rows) {
    const mine = saved.filter((x) => low(x.username) === low(r.username))
    const account = (h: string) => JSON.stringify([h, low(r.username)])
    let differs = false
    const hosts = r.hosts.filter((h) => {
      const sites = sitesFor([h])
      const have = mine.filter((x) => sites.some((s) => hostMatches(s, x.sites)))
      if (have.some((x) => x.password === r.password || x.password === decoded(r.password)) || sites.some((s) => seen.get(account(s))?.has(r.password))) return false
      if (have.length) { changed.add(have[0]!.name); differs = true }
      return !have.length
    })
    if (!hosts.length) { if (!differs) duplicates++; continue }
    const login: NewLogin = { i: r.i, hosts, name: nameFor({ ...r, hosts }, taken), common: isCommon(r.password, known), clash: false, coded: decoded(r.password) !== r.password, fields: { username: r.username, password: r.password } }
    for (const k of sitesFor(hosts).map(account)) {
      const other = seen.get(k)
      if (!other) { seen.set(k, new Map([[r.password, login]])); continue }
      login.clash = true
      other.values().next().value!.clash = true // any after the first are marked already
      other.set(r.password, login)
    }
    logins.push(login)
  }
  return { logins, duplicates, changed: [...changed], skipped, archived, room: Math.max(0, MAX_SECRETS - all.length), ...(guessed ? { guessed } : {}) }
}

/** Counts, sites, names and usernames (the owner picks between two accounts on one site). Never a password, not even one that is also the username. */
export async function previewCsv(ctx: Ctx, bytes: Uint8Array): Promise<CsvPreview> {
  const { logins, ...rest } = await read(ctx, bytes)
  return {
    logins: logins.map(({ i, hosts, name, common, clash, coded, fields }) => ({
      i, sites: [...new Set(hosts.map((h) => sitesFor([h])[0]!))], name,
      username: fields.username.toLowerCase().includes(fields.password.toLowerCase()) ? hintFor('login', fields) : fields.username,
      ...(common ? { common } : {}), ...(clash ? { clash } : {}), ...(coded ? { coded } : {}),
    })),
    ...rest,
  }
}

/** Save the picked rows as logins, all or none: typed only into their own sites (vault_fill), asking each time, like one added by hand. */
export async function importCsv(ctx: Ctx, bytes: Uint8Array, pick: Set<number>): Promise<{ added: number }> {
  const { logins, room } = await read(ctx, bytes)
  const picked = logins.filter((l) => pick.has(l.i))
  if (!picked.length) throw new HttpError(400, 'Nothing to import: those logins are already saved, or none were picked')
  if (picked.length > room) throw new HttpError(400, `The vault has room for ${room} more (${MAX_SECRETS} at most). Pick fewer.`)
  ctx.db.transaction(() => { for (const l of picked) upsert(ctx, { name: l.name, kind: 'login', fields: l.fields, sites: sitesFor(l.hosts), tools: ['vault_fill'] }) })()
  ctx.audit.log('vault_import', undefined, { count: picked.length })
  return { added: picked.length }
}
