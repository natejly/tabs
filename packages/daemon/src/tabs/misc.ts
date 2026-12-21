// tabs doctor, trace, theme, feedback, browser and triage: small commands that each call one route of a running server (or run a local tool).
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { api, bytes, CliError, err, flags, ms, out, printJson, sinceOf, type Conn, type Global } from './client.js'
import { runningDaemon } from '../control.js'

interface Db { path: string; bytes: number; walBytes: number; freePages: number; reclaimableBytes: number; suggested: boolean; freeDiskBytes: number }

// ---- doctor ----------------------------------------------------------------------------------------------------------------
export const DOCTOR_USAGE = `tabs doctor [--dry-run] [--fix] [--force]
  Checks this computer and the running server, and compacts the database when it holds free space.
  --dry-run  say what --fix would do (the default)    --fix  compact the database    --force  even while sessions are running`

export interface Check { name: string; ok: boolean; detail: string; warn?: boolean }
const onPath = (bin: string): boolean => spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' }).status === 0

/** Local checks: no server needed. */
export function localChecks(dataRoot: string, node = process.versions.node): Check[] {
  const file = join(dataRoot, 'server.db')
  const major = Number(node.split('.')[0])
  const c: Check[] = [
    { name: 'Node', ok: major >= 22, detail: major >= 22 ? `v${node}` : `v${node}; Tabs needs 22 or newer` },
    { name: 'Data folder', ok: existsSync(dataRoot), detail: existsSync(dataRoot) ? dataRoot : `${dataRoot} does not exist yet (Tabs creates it on first start)` },
  ]
  if (existsSync(file)) c.push({ name: 'Database', ok: true, detail: `${bytes(statSync(file).size)} at ${file}` })
  for (const [name, fileName] of [['Owner token file', 'server.json'], ['Command token file', 'cli.json']] as const) {
    const tok = join(dataRoot, fileName)
    if (existsSync(tok)) { const mode = statSync(tok).mode & 0o077; c.push({ name, ok: process.platform === 'win32' || mode === 0, detail: mode === 0 ? 'readable only by you' : `readable by others (mode ${(statSync(tok).mode & 0o777).toString(8)}); run: chmod 600 "${tok}"` }) }
  }
  const d = runningDaemon(dataRoot)
  c.push({ name: 'Daemon', ok: true, warn: !d, detail: d ? `running, pid ${d.pid}` : 'not running (only needed for this computer to run Bot tools)' })
  for (const [bin, what] of [['claude', 'Claude Code'], ['codex', 'Codex'], ['git', 'Git']] as const) c.push({ name: what, ok: true, warn: !onPath(bin), detail: onPath(bin) ? `\`${bin}\` is on PATH` : `\`${bin}\` is not on PATH${bin === 'git' ? '; coding sessions need it' : '; only needed if you use it'}` })
  return c
}

export async function doctor(argv: readonly string[], g: Global, c: () => Promise<Conn>, dataRoot: string): Promise<number> {
  const f = flags(argv, { options: { 'dry-run': { type: 'boolean' }, fix: { type: 'boolean' }, force: { type: 'boolean' } } })
  if (f.values.fix && f.values['dry-run']) throw new CliError('--fix and --dry-run cannot go together.')
  const checks = localChecks(dataRoot)
  let conn: Conn | undefined
  try { conn = await c() } catch (e) { checks.push({ name: 'Server', ok: false, detail: e instanceof CliError ? e.message : String(e) }) }
  let db: Db | undefined, plan = 'The database has no free space to give back.', status = 0
  if (conn) {
    const info = await api<{ pid: number; uptimeMs: number }>(conn, 'GET', '/api/tabscli/info').catch(() => null)
    checks.push({ name: 'Server', ok: true, detail: info ? `answering at ${conn.url}, pid ${info.pid}, up ${ms(info.uptimeMs)}` : `answering at ${conn.url} (an older server: no database report)` })
    const h = await api<{ recent: unknown[]; crashes: number; stuckJobs: unknown[] }>(conn, 'GET', '/api/health/summary').catch(() => null)
    if (h) checks.push({ name: 'Last 24 hours', ok: h.crashes === 0 && h.stuckJobs.length === 0, warn: h.recent.length > 0, detail: `${h.recent.length} logged error${h.recent.length === 1 ? '' : 's'}, ${h.crashes} crash${h.crashes === 1 ? '' : 'es'}, ${h.stuckJobs.length} stuck job${h.stuckJobs.length === 1 ? '' : 's'}` })
    db = info ? await api<Db>(conn, 'GET', '/api/tabscli/db') : undefined
    if (db) {
      checks.push({ name: 'Free disk', ok: db.freeDiskBytes < 0 || db.freeDiskBytes > db.bytes * 1.2, detail: db.freeDiskBytes < 0 ? 'unknown' : bytes(db.freeDiskBytes) })
      if (db.reclaimableBytes > 0) plan = `${bytes(db.reclaimableBytes)} of the ${bytes(db.bytes)} database is empty pages${db.suggested ? ' (worth reclaiming)' : ''}.`
    }
  }
  if (g.json && !f.values.fix) { printJson({ checks, database: db ?? null, plan }); return checks.some((x) => !x.ok) ? 1 : 0 }
  for (const x of checks) out(`${x.ok ? (x.warn ? '!' : '✓') : '✗'} ${x.name.padEnd(18)} ${x.detail}`)
  out(`\n${plan}`)
  if (f.values.fix && conn && db && db.reclaimableBytes > 0) {
    const active = (await api<{ active: number }>(conn, 'GET', '/api/claude-code/summary').catch(() => null))?.active ?? 0
    if (active > 0 && !f.values.force) throw new CliError(`${active} coding session${active === 1 ? ' is' : 's are'} running, and compacting pauses the server for a moment. Let them finish, or add --force.`)
    const r = await api<{ reclaimedBytes: number }>(conn, 'POST', '/api/tabscli/db/reclaim', {}, { ms: 600_000 })
    out(`Compacted: ${bytes(r.reclaimedBytes)} given back.`)
  } else if (!f.values.fix && db && db.reclaimableBytes > 0) out('Run `tabs doctor --fix` to compact it.')
  if (f.values.fix && !conn) status = 1
  return status || (checks.some((x) => !x.ok) ? 1 : 0)
}

// ---- trace ------------------------------------------------------------------------------------------------------------------
export async function trace(argv: readonly string[], g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  if (sub !== 'summary') { out('tabs trace summary [--since 1h|24h|7d|2026-12-01] [--limit <events>]\n  Latency and errors of tool calls and turns, from the loop trace.'); return sub ? 2 : 0 }
  const f = flags(rest, { options: { since: { type: 'string' }, limit: { type: 'string' } } })
  const since = f.values.since ? sinceOf(f.values.since) : undefined
  if (f.values.since && since === undefined) throw new CliError('--since is like 30m, 24h, 7d or 2026-12-01.')
  const q = new URLSearchParams({ ...(since ? { since: String(since) } : {}), ...(f.values.limit ? { limit: f.values.limit } : {}) })
  const s = await api<{ events: number; turns: { count: number; byReason: Record<string, number> }; tools: { name: string; calls: number; errors: number; p50Ms: number; p95Ms: number }[]; errors: { error: string; count: number }[] }>(await c(), 'GET', `/api/tabscli/trace?${q}`)
  if (g.json) { printJson(s); return 0 }
  out(`${s.events} events, ${s.turns.count} turns${Object.entries(s.turns.byReason).map(([k, n]) => ` · ${k} ${n}`).join('')}`)
  for (const t of s.tools.slice(0, 15)) out(`  ${t.name.padEnd(28)} ${String(t.calls).padStart(5)} calls  p50 ${ms(t.p50Ms).padStart(8)}  p95 ${ms(t.p95Ms).padStart(8)}  ${t.errors ? `${t.errors} failed` : ''}`)
  if (s.errors.length) { out('\nFailures'); for (const e of s.errors.slice(0, 10)) out(`  ${String(e.count).padStart(4)}x  ${e.error}`) }
  return 0
}

// ---- theme ------------------------------------------------------------------------------------------------------------------
interface EnvList { current: { id: string; setAt: number } | null; themes: { id: string; name: string; base: string; image?: string; error?: string }[] }
const THEME_HELP = `tabs theme list                       the themes in the server's themes folder (<data root>/themes/<id>.json, optional <id>.jpg|png|webp)
tabs theme set <id>                  make that theme the default and switch every connected window to it, once
tabs theme set <file.json> [--id x] [--image bg.jpg]   publish a theme file (T3 Code or VS Code format), then set it
tabs theme show                      what is set now
tabs theme clear                     stop publishing a default (themes already added stay)`
export async function theme(argv: readonly string[], g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  if (sub === 'list' || sub === 'show') {
    const r = await api<EnvList>(await c(), 'GET', '/api/themes/environment')
    if (g.json) { printJson(r); return 0 }
    if (sub === 'show') { out(r.current ? `${r.current.id} (set ${new Date(r.current.setAt).toISOString().slice(0, 16).replace('T', ' ')})` : 'No environment theme is set.'); return 0 }
    if (!r.themes.length) out('No themes in the themes folder yet.')
    for (const t of r.themes) out(`${r.current?.id === t.id ? '*' : ' '} ${t.id.padEnd(24)} ${t.error ? `unreadable: ${t.error}` : `${t.name} (${t.base})${t.image ? ', background image' : ''}`}`)
    return 0
  }
  if (sub === 'clear') { const r = await api<{ cleared: boolean }>(await c(), 'DELETE', '/api/themes/environment'); out(r.cleared ? 'Cleared.' : 'No environment theme was set.'); return 0 }
  if (sub === 'set') {
    const f = flags(rest, { options: { id: { type: 'string' }, image: { type: 'string' } } })
    const arg = f.positionals[0]
    if (!arg) throw new CliError('Usage: tabs theme set <id | file.json> [--id <id>] [--image <file>]')
    const conn = await c()
    if (existsSync(arg) && statSync(arg).isFile()) {
      const id = f.values.id ?? basename(arg).replace(/\.theme\.json$|\.json$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
      const image = f.values.image ? readFileSync(f.values.image).toString('base64') : undefined
      const r = await api<{ ids: string[] }>(conn, 'POST', '/api/themes/environment/publish', { id, text: readFileSync(arg, 'utf8'), ...(image ? { imageBase64: image } : {}) })
      out(`Published "${id}" and switched connected windows to it (${r.ids.length} theme${r.ids.length === 1 ? '' : 's'}).`)
      return 0
    }
    const r = await api<{ ids: string[] }>(conn, 'PUT', '/api/themes/environment', { id: arg })
    out(`Switched connected windows to "${arg}" (${r.ids.length} theme${r.ids.length === 1 ? '' : 's'}).`)
    return 0
  }
  out(THEME_HELP); return sub ? 2 : 0
}

// ---- feedback ---------------------------------------------------------------------------------------------------------------
export async function feedback(argv: readonly string[], g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  if (sub === 'list') {
    const r = await api<{ notes: { at: number; kind: string; text: string }[] }>(await c(), 'GET', '/api/tabscli/feedback')
    if (g.json) { printJson(r); return 0 }
    if (!r.notes.length) out('No notes yet.')
    for (const n of r.notes) out(`${new Date(n.at).toISOString().slice(0, 16).replace('T', ' ')}  ${n.kind.padEnd(5)} ${n.text.split('\n')[0]}`)
    return 0
  }
  if (sub === 'send') {
    const f = flags(rest, { options: { kind: { type: 'string' } } })
    const text = f.positionals.join(' ').trim()
    if (!text) throw new CliError('Usage: tabs feedback send <text> [--kind bug|idea|note]')
    const r = await api<{ at: number }>(await c(), 'POST', '/api/tabscli/feedback', { text, ...(f.values.kind ? { kind: f.values.kind } : {}) })
    out(g.json ? JSON.stringify(r) : 'Saved in your data folder (feedback.jsonl). It is not sent anywhere.')
    return 0
  }
  out('tabs feedback send <text> [--kind bug|idea|note]   keep a note (local only)\ntabs feedback list'); return sub ? 2 : 0
}

// ---- browser ----------------------------------------------------------------------------------------------------------------
export async function browser(argv: readonly string[], _g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  if (sub === 'setup') { // download Chromium on the server computer when it has no Chrome (T3's `browser setup`)
    const conn = await c()
    type S = { state: string; output: string; hint?: string }
    let r = await api<S>(conn, 'POST', '/api/boathouse-browser/setup', {})
    for (let i = 0; r.state === 'running' && i < 600; i++) { await new Promise((x) => setTimeout(x, 1000)); r = await api<S>(conn, 'GET', '/api/boathouse-browser/setup') }
    if (r.state === 'ready') { out('A browser is ready on the server computer.'); return 0 }
    err(r.output.trim() || 'Chromium did not download.')
    if (r.hint) err(`On Linux the browser also needs system libraries: ${r.hint}`)
    return 1
  }
  if (sub !== 'open') { out('tabs browser open <url> [--bot <id> | --thread <id>]\n  Opens the page in a Bot\'s browser in Tabs (the main Bot by default). Works as the BROWSER command.\ntabs browser setup\n  Downloads Chromium (about 120 MB) on the server computer when it has no Chrome, so Bots can browse there.'); return sub ? 2 : 0 }
  const f = flags(rest, { options: { bot: { type: 'string' }, thread: { type: 'string' } } })
  const url = f.positionals[0]
  if (!url || !/^https?:\/\//i.test(url)) throw new CliError('Usage: tabs browser open <http(s) url>')
  const conn = await c()
  let bot = f.values.bot
  if (!bot && f.values.thread) bot = (await api<{ agentId: string }>(conn, 'GET', `/api/claude-code/sessions/${encodeURIComponent(f.values.thread)}`)).agentId
  if (!bot) bot = (await api<{ id: string; isMain?: boolean; kind?: string }[]>(conn, 'GET', '/api/agents')).find((a) => a.isMain)?.id
  if (!bot) throw new CliError('No Bot to open it in. Pass --bot <id>.')
  await api(conn, 'POST', `/api/boathouse-browser/${encodeURIComponent(bot)}/open`, { url })
  out(`Opened ${url} in the Bot's browser.`)
  return 0
}

// ---- triage -----------------------------------------------------------------------------------------------------------------
export const TRIAGE_PLAYBOOK = (dataRoot: string): string => `You are triaging a Tabs install. Read-only first, change nothing until you have a diagnosis.
1. Run \`tabs doctor\` and \`tabs trace summary --since 24h\`, and \`tabs status\`.
2. Look at the newest files in ${join(dataRoot, 'logs')} (server.log, loop.jsonl, daemon.log). Never print tokens or the contents of server.json.
3. Name the most likely cause of what is wrong, with the log line or number that shows it.
4. Propose the smallest fix and wait for approval before running anything that changes data (\`tabs doctor --fix\` compacts the database; nothing else is needed for a fix to be safe).
5. Save a short note with \`tabs feedback send "<what you found>" --kind bug\`.`
export async function triage(argv: readonly string[], _g: Global, dataRoot: string): Promise<number> {
  const f = flags(argv, { options: { engine: { type: 'string' }, print: { type: 'boolean' } } })
  const prompt = TRIAGE_PLAYBOOK(dataRoot)
  const engine = f.values.engine ?? 'claude'
  if (f.values.print) { out(prompt); return 0 }
  if (engine !== 'claude' && engine !== 'codex') throw new CliError('--engine is claude or codex.')
  if (!onPath(engine)) throw new CliError(`\`${engine}\` is not on PATH. Install it, or use --print and paste the playbook where you like.`)
  const p = spawn(engine, [prompt], { stdio: 'inherit' })
  return new Promise((res) => p.on('exit', (code) => res(code ?? 1)))
}
