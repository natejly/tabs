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
}
const NOT_EXPORT = 'This does not look like a password export. Its first row must name the columns, with one for the URL and one for the password.'
const TOO_MANY = `That file has more than ${MAX_ROWS} rows. Split it and import the parts.`
const CUT = 'This file is cut off or damaged: a quoted value is never closed. Export it again.'

interface Row { i: number; hosts: string[]; title: string; username: string; password: string }
/** A login this file adds. `i` names it in the import request; `fields` never leaves this module except into the vault. */
interface NewLogin { i: number; site: string; name: string; hint: string; common: boolean; sites: string[]; fields: { username: string; password: string } }
export interface CsvPreview { logins: { i: number; site: string; name: string; hint: string; common?: true }[]; duplicates: number; /** Saved logins whose password differs in the file. */ changed: string[]; skipped: number; room: number; /** Not UTF-8, so accented letters are a guess. */ guessed?: true }

/** Managers write UTF-8. A file saved again by a spreadsheet may be UTF-16 (it has a BOM) or Windows-1252. TextDecoder drops the BOM. */
function decode(b: Uint8Array): { text: string; guessed: boolean } {
  const enc = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8'
  try { return { text: new TextDecoder(enc, { fatal: true }).decode(b), guessed: false } } catch { return { text: new TextDecoder('windows-1252').decode(b), guessed: true } }
}

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i
/** The web hosts in a website cell, as written. Bitwarden puts several addresses in one cell. An app (android://), a word or an empty cell has none. */
function hostsOf(cell: string): string[] {
  const s = cell.slice(0, MAX_CELL).trim()
  const parts = s.split(s.includes('://') ? /[\s,]+(?=[a-z][a-z0-9+.-]*:\/\/)/i : /[\s,]+/)
  const hosts = parts.flatMap((p) => {
    if (!SCHEME.test(p) && !p.includes('.')) return []
    try { const u = new URL(SCHEME.test(p) ? p : `https://${p}`); return /^https?:$/.test(u.protocol) && isSite(u.hostname) ? [u.hostname] : [] } catch { return [] }
  })
  return [...new Set(hosts)].slice(0, 20)
}
const bare = (h: string): string => h.replace(/^www\./, '')
/** Where the login may be typed: each host, and for a whole site its www. twin too. */
const sitesFor = (hosts: string[]): string[] => [...new Set(hosts.flatMap((h) => (registrableDomain(h) === bare(h) && h.includes('.') && !/\d$/.test(h) ? [bare(h), `www.${bare(h)}`] : [h])))]

function rowsOf(bytes: Uint8Array): { rows: Row[]; skipped: number; guessed: boolean } {
  const d = decode(bytes)
  const text = d.text.trimStart()
  const first = text.slice(0, MAX_CELL).split(/[\r\n]/, 1)[0]!
  // A spreadsheet in some regions saves with semicolons or tabs.
  for (const delim of [',', ';', '\t']) {
    const head = (parseCsv(first, delim)[0] ?? []).map((h) => h.trim().toLowerCase())
    const at = (k: keyof typeof COLS) => head.findIndex((h) => COLS[k].includes(h))
    const [url, username, password, title] = [at('url'), at('username'), at('password'), at('title')]
    if (url < 0 || password < 0) continue
    let body: string[][]
    try { body = parseCsv(text, delim, true).slice(1) } catch { throw new HttpError(400, CUT) }
    if (body.length > MAX_ROWS) throw new HttpError(400, TOO_MANY)
    const rows: Row[] = []
    let skipped = 0
    body.forEach((c, i) => {
      if (c.every((x) => !x.trim())) return
      const r = { i, hosts: hostsOf(c[url] ?? ''), title: c[title] ?? '', username: c[username] ?? '', password: c[password] ?? '' }
      // More cells than columns: an unquoted comma moved everything along, so the password cannot be trusted.
      if (c.slice(head.length).some(Boolean) || !r.password || !r.hosts.length || Buffer.byteLength(JSON.stringify({ username: r.username, password: r.password })) > MAX_VALUE) skipped++
      else rows.push(r)
    })
    return { rows, skipped, guessed: d.guessed }
  }
  throw new HttpError(400, NOT_EXPORT)
}

const slug = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
/** The name a Bot sees: the entry's title, else its site. Never with the password in it, nor the username (iCloud Keychain titles read "github.com (me@example.com)"). */
function nameFor(r: Row, taken: Set<string>): string {
  const user = r.username.includes('@') ? r.username : `(${r.username})`
  const title = r.title.includes(r.password) ? '' : r.title.split(user).join(' ')
  const base = [slug(title), slug(bare(r.hosts[0]!))].find((s) => SLUG.test(s)) ?? 'login'
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base.slice(0, 35)}-${n}`
    if (!taken.has(name)) { taken.add(name); return name }
  }
}
/** A plain word or number. A saved password is hidden wherever it appears, so this one would also hide that word in chats. */
const isCommon = (pw: string): boolean => pw.length <= 12 && /^(?:\p{L}+|\d+)$/u.test(pw)

/** What the file would add: rows already in the vault (same site and username) and repeats inside the file are left out. */
async function read(ctx: Ctx, bytes: Uint8Array): Promise<{ logins: NewLogin[] } & Omit<CsvPreview, 'logins'>> {
  const { rows, skipped, guessed } = rowsOf(bytes)
  const all = secrets(ctx).list()
  const same = (a = '', b = '') => a.trim().toLowerCase() === b.trim().toLowerCase()
  const saved: { name: string; sites: string[]; username?: string; password?: string }[] = []
  for (const s of all) {
    if (s.kind !== 'login') continue
    try { const { username, password } = fieldsOf(ctx, s); saved.push({ name: s.name, sites: await sitesOf(ctx, s), username, password }) } catch { /* unreadable: cannot be compared */ }
  }
  const taken = new Set(all.map((s) => s.name)), changed = new Set<string>(), seen = new Set<string>(), logins: NewLogin[] = []
  let duplicates = 0
  for (const r of rows) {
    const sites = sitesFor(r.hosts)
    const have = saved.filter((x) => same(x.username, r.username) && sites.some((h) => hostMatches(h, x.sites)))
    const keys = sites.map((h) => JSON.stringify([h, r.username.trim().toLowerCase(), r.password]))
    if (have.some((x) => x.password === r.password) || keys.some((k) => seen.has(k))) { duplicates++; continue }
    if (have.length) { changed.add(have[0]!.name); continue }
    for (const k of keys) seen.add(k)
    const fields = { username: r.username, password: r.password }
    logins.push({ i: r.i, site: bare(r.hosts[0]!), name: nameFor(r, taken), hint: hintFor('login', fields), common: isCommon(r.password), sites, fields })
  }
  return { logins, duplicates, changed: [...changed], skipped, room: Math.max(0, MAX_SECRETS - all.length), ...(guessed ? { guessed } : {}) }
}

/** Counts, sites and names. Never a password, and of a username only the first letter the vault already shows. */
export async function previewCsv(ctx: Ctx, bytes: Uint8Array): Promise<CsvPreview> {
  const { logins, ...rest } = await read(ctx, bytes)
  return { logins: logins.map(({ i, site, name, hint, common }) => ({ i, site, name, hint, ...(common ? { common } : {}) })), ...rest }
}

/** Save the picked rows as logins: typed only into their own sites (vault_fill), asking each time, like one added by hand. */
export async function importCsv(ctx: Ctx, bytes: Uint8Array, pick: Set<number>): Promise<{ added: number }> {
  const { logins, room } = await read(ctx, bytes)
  const picked = logins.filter((l) => pick.has(l.i))
  if (!picked.length) throw new HttpError(400, 'Nothing to import: those logins are already saved, or none were picked')
  if (picked.length > room) throw new HttpError(400, `The vault has room for ${room} more (${MAX_SECRETS} at most). Pick fewer.`)
  for (const l of picked) upsert(ctx, { name: l.name, kind: 'login', fields: l.fields, sites: l.sites, tools: ['vault_fill'] })
  ctx.audit.log('vault_import', undefined, { count: picked.length })
  return { added: picked.length }
}
