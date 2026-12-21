import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { liftArgs, liftUrl } from './lift.js'

/** MCP servers the owner's agents load from their own config files, offered for adding to Tabs's list. Read-only: no agent's file is ever written. */
export interface Found {
  /** Stable key: same server in several files lists once. */
  key: string
  name: string
  type?: 'stdio' | 'http'
  /** SSE and WebSocket servers cannot be handed to a session. */
  unsupported?: 'sse'
  command?: string
  args?: string[]
  env?: { name: string; value: string }[]
  url?: string
  headers?: { name: string; value: string }[]
  /** Variables whose written-out value is left behind: the owner types them again. */
  valuesToEnter: string[]
  /** Settings of the entry Tabs does not carry over. */
  dropped: string[]
  disabled: boolean
  sources: { agent: string; file: string; project?: string }[]
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
// Only a plain reference, alone or after an auth scheme, travels: a default (`${T:-sk-...}`) or text beside it can hold the secret itself.
const REF = /^(?:(?:Bearer|Basic|Token) )?\$\{(?:env:)?[A-Za-z_][A-Za-z0-9_]*\}$/

/** A secret written into an argument or the URL stays behind like an env value: its place keeps a `${MCP_SECRET_n}` reference and the owner types it again. */
const left = (enter: string[], what: string, ref: string) => { let n = 0; return (): string => (enter.push(what), `\${${ref}_${++n}}`) }
const argsOf = (v: unknown, enter: string[]): string[] => liftArgs(Array.isArray(v) ? v.filter((a): a is string => typeof a === 'string') : [], left(enter, 'a secret in the arguments', 'MCP_SECRET_ARG'))
const urlOf = (u: string, enter: string[]): string => liftUrl(u, left(enter, 'a secret in the URL', 'MCP_SECRET_URL'))

function pairs(m: unknown, enter: string[], label = (n: string) => n): { name: string; value: string }[] {
  if (!isRec(m)) return []
  return Object.entries(m).flatMap(([name, v]) => {
    if (typeof v !== 'string') return []
    if (v === '' || REF.test(v)) return [{ name, value: v }]
    enter.push(label(name))
    return [{ name, value: '' }]
  })
}
const JSON_KEYS = new Set(['type', 'command', 'args', 'env', 'url', 'serverUrl', 'httpUrl', 'headers', 'disabled', 'enabled'])

/** One `mcpServers` entry as Claude, Cursor, Kiro, Antigravity and fx write it. */
export function jsonEntry(name: string, e: unknown): Omit<Found, 'key' | 'sources'> | undefined {
  if (!isRec(e)) return undefined
  const valuesToEnter: string[] = []
  const common = { name, valuesToEnter, dropped: Object.keys(e).filter((k) => !JSON_KEYS.has(k)), disabled: 'enabled' in e ? e.enabled === false : e.disabled === true }
  const command = str(e.command)
  if (command !== undefined) return { ...common, type: 'stdio', command, args: argsOf(e.args, valuesToEnter), env: pairs(e.env, valuesToEnter) }
  const url = str(e.url) ?? str(e.serverUrl) ?? str(e.httpUrl)
  if (url === undefined || e.type === 'ws') return undefined
  if (e.type === 'sse') return { ...common, unsupported: 'sse' }
  return { ...common, type: 'http', url: urlOf(url, valuesToEnter), headers: pairs(e.headers, valuesToEnter, (h) => `${h} header`) }
}
const jsonServers = (m: unknown): Omit<Found, 'key' | 'sources'>[] => (isRec(m) ? Object.entries(m).flatMap(([n, e]) => jsonEntry(n, e) ?? []) : [])
const parseJsonc = (t: string): unknown => { try { return JSON.parse(t) } catch { return JSON.parse(t.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1')) } }

type Entry = Omit<Found, 'key' | 'sources'> & { project?: string }
export const parseMcpJson = (t: string): Entry[] => { const f = parseJsonc(t); return isRec(f) ? jsonServers(f.mcpServers) : [] }
/** `.claude.json`: user servers, then each project's own. */
export function parseClaudeJson(t: string): Entry[] {
  const f = parseJsonc(t)
  if (!isRec(f)) return []
  return [...jsonServers(f.mcpServers), ...(isRec(f.projects) ? Object.entries(f.projects).flatMap(([dir, p]) => (isRec(p) ? jsonServers(p.mcpServers).map((x) => ({ ...x, project: dir })) : [])) : [])]
}

// ---- the TOML subset Codex's config.toml uses: tables, strings, numbers, booleans, arrays and inline tables ----
function val(t: string, i: number): [unknown, number] {
  const ws = (): void => { while (i < t.length && /\s/.test(t[i]!)) i++ }
  ws()
  const c = t[i]
  if (c === '"' || c === "'") {
    const lit = c === "'"
    const triple = t.startsWith(c.repeat(3), i)
    const q = triple ? c.repeat(3) : c
    i += q.length
    let out = ''
    while (i < t.length && !t.startsWith(q, i)) {
      if (!lit && t[i] === '\\') { const n = t[i + 1]; out += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'u' ? String.fromCharCode(parseInt(t.slice(i + 2, i + 6), 16)) : n; i += n === 'u' ? 6 : 2; continue }
      out += t[i++]
    }
    return [out, i + q.length]
  }
  if (c === '[') {
    const arr: unknown[] = []
    i++
    for (;;) {
      ws()
      while (t[i] === '#') { while (i < t.length && t[i] !== '\n') i++; ws() }
      if (t[i] === ']') return [arr, i + 1]
      const [v, n] = val(t, i); arr.push(v); i = n; ws()
      if (t[i] === ',') i++
      else if (t[i] !== ']') throw new Error('bad array')
    }
  }
  if (c === '{') {
    const o: Rec = {}
    i++
    for (;;) {
      ws()
      if (t[i] === '}') return [o, i + 1]
      const [k, n] = key(t, i); i = n; ws()
      if (t[i] !== '=') throw new Error('bad inline table')
      const [v, m] = val(t, i + 1); o[k.join('.')] = v; i = m; ws()
      if (t[i] === ',') i++
      else if (t[i] !== '}') throw new Error('bad inline table')
    }
  }
  const m = /^[^\s,\]}#]+/.exec(t.slice(i))
  if (!m) throw new Error('bad value')
  const w = m[0]
  return [w === 'true' ? true : w === 'false' ? false : Number.isFinite(Number(w)) ? Number(w) : w, i + w.length]
}
function key(t: string, i: number): [string[], number] {
  const parts: string[] = []
  for (;;) {
    while (t[i] === ' ' || t[i] === '\t') i++
    if (t[i] === '"' || t[i] === "'") { const [s, n] = val(t, i); parts.push(String(s)); i = n } else { const m = /^[A-Za-z0-9_-]+/.exec(t.slice(i)); if (!m) throw new Error('bad key'); parts.push(m[0]); i += m[0].length }
    while (t[i] === ' ' || t[i] === '\t') i++
    if (t[i] === '.') i++
    else return [parts, i]
  }
}
/** Enough TOML for `[mcp_servers.<name>]` tables. Unreadable text throws; the caller treats the file as naming nothing. */
export function toml(t: string): Rec {
  const root: Rec = {}
  let cur = root
  let i = 0
  const down = (o: Rec, path: string[]): Rec => path.reduce((a, k) => (isRec(a[k]) ? a[k] as Rec : (a[k] = {}) as Rec), o)
  while (i < t.length) {
    while (i < t.length && /\s/.test(t[i]!)) i++
    if (i >= t.length) break
    if (t[i] === '#') { while (i < t.length && t[i] !== '\n') i++; continue }
    if (t[i] === '[') {
      const arr = t[i + 1] === '['
      const [path, n] = key(t, i + (arr ? 2 : 1))
      i = n
      while (t[i] === ' ') i++
      i += arr ? 2 : 1
      cur = down(root, path)
      continue
    }
    const [k, n] = key(t, i)
    i = n
    while (t[i] === ' ' || t[i] === '\t') i++
    if (t[i] !== '=') throw new Error('bad line')
    const [v, m] = val(t, i + 1)
    i = m
    const holder = down(cur, k.slice(0, -1))
    holder[k[k.length - 1]!] = v
  }
  return root
}

const CODEX_KEYS = new Set(['command', 'args', 'env', 'env_vars', 'url', 'bearer_token_env_var', 'http_headers', 'env_http_headers', 'enabled'])
/** Codex `[mcp_servers.<name>]`. Variables Codex passes through from its own environment come as `${NAME:-}` references. */
export function parseCodexToml(t: string): Entry[] {
  const f = toml(t)
  if (!isRec(f.mcp_servers)) return []
  return Object.entries(f.mcp_servers).flatMap(([name, e]): Entry[] => {
    if (!isRec(e)) return []
    const valuesToEnter: string[] = []
    const common = { name, valuesToEnter, dropped: Object.keys(e).filter((k) => !CODEX_KEYS.has(k)), disabled: e.enabled === false }
    const passed = (Array.isArray(e.env_vars) ? e.env_vars : []).flatMap((x) => { const n = typeof x === 'string' ? x : isRec(x) ? str(x.name) : undefined; return n ? [{ name: n, value: `\${${n}:-}` }] : [] })
    const first = <A extends { name: string }>(l: A[], k: (n: string) => string = (n) => n): A[] => { const seen = new Set<string>(); return l.filter((x) => !seen.has(k(x.name)) && !!seen.add(k(x.name))) }
    const command = str(e.command)
    if (command !== undefined) return [{ ...common, type: 'stdio', command, args: argsOf(e.args, valuesToEnter), env: first([...pairs(e.env, valuesToEnter), ...passed]) }]
    const url = str(e.url)
    if (url === undefined) return []
    const bearer = str(e.bearer_token_env_var)
    const headers = first([
      ...pairs(e.http_headers, valuesToEnter, (h) => `${h} header`),
      ...(bearer ? [{ name: 'Authorization', value: `Bearer \${${bearer}}` }] : []),
      ...(isRec(e.env_http_headers) ? Object.entries(e.env_http_headers).flatMap(([h, v]) => (typeof v === 'string' ? [{ name: h, value: `\${${v}:-}` }] : [])) : []),
    ], (n) => n.toLowerCase())
    return [{ ...common, type: 'http', url: urlOf(url, valuesToEnter), headers }]
  })
}

interface Src { agent: string; file: string; parse: (t: string) => Entry[] }
/** Test seam: where to look. */
export const homes = { home: (): string => os.homedir(), env: (): NodeJS.ProcessEnv => process.env }

export function sources(): Src[] {
  const home = homes.home(), env = homes.env()
  const dir = (v: string, fb: string) => (env[v]?.trim() ? env[v]!.trim() : path.join(home, fb))
  return [
    { agent: 'Claude', file: path.join(env.CLAUDE_CONFIG_DIR?.trim() || home, '.claude.json'), parse: parseClaudeJson },
    { agent: 'Codex', file: path.join(dir('CODEX_HOME', '.codex'), 'config.toml'), parse: parseCodexToml },
    { agent: 'Cursor', file: path.join(home, '.cursor', 'mcp.json'), parse: parseMcpJson },
    { agent: 'Kiro', file: path.join(home, '.kiro', 'settings', 'mcp.json'), parse: parseMcpJson },
    { agent: 'Antigravity', file: path.join(home, '.gemini', 'antigravity', 'mcp_config.json'), parse: parseMcpJson },
  ]
}

const same = (e: Entry): string => JSON.stringify([e.name, e.type ?? e.unsupported, e.command, e.args, e.url, e.env, e.headers])
/** Every server the agents' files name; one server in several files lists once with each file. A missing or unreadable file names none. */
export function findAgentServers(): Found[] {
  const home = homes.home()
  const tilde = (f: string) => (f === home || f.startsWith(home + path.sep) ? `~${f.slice(home.length)}` : f)
  const merged = new Map<string, Found>()
  for (const s of sources()) {
    let entries: Entry[] = []
    try { entries = s.parse(fs.readFileSync(s.file, 'utf8')) } catch { continue }
    for (const { project, ...e } of entries) {
      const k = same(e)
      const src = { agent: s.agent, file: tilde(s.file), ...(project ? { project: tilde(project) } : {}) }
      const had = merged.get(k)
      if (had) { had.sources.push(src); for (const d of e.dropped) if (!had.dropped.includes(d)) had.dropped.push(d) } else merged.set(k, { ...e, key: k, sources: [src] })
    }
  }
  return [...merged.values()]
}
