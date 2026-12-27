import { log } from './log.js';
import fs from 'node:fs'
import path from 'node:path'
import { redact, redactDeep } from './redact.js'
import type { Ctx } from './ctx.js'
import { unattendedAgent } from './providers/background.js'

/** Plug a service in later (`setErrorReporter`). The default does nothing. */
export interface ErrorReporter {
  report(err: unknown, ctx?: Record<string, unknown>): void
}

const noop: ErrorReporter = { report() {} }
let reporter: ErrorReporter = noop
export function setErrorReporter(r: ErrorReporter | null): void { reporter = r ?? noop }

/** silent = log only, soft = a plain one-line notice, loud = a real failure the owner must act on. */
export const ERROR_LEVELS = ['silent', 'soft', 'loud'] as const
export type ErrorLevel = (typeof ERROR_LEVELS)[number]
export const ERROR_SURFACES = ['server', 'loop', 'wake', 'send', 'push', 'job', 'http', 'renderer', 'main', 'process', 'client'] as const
export type ErrorSurface = (typeof ERROR_SURFACES)[number]

/** Defaults from source/scope so call sites that predate levels keep working. */
export function classify(source: string, scope: string): { level: ErrorLevel; surface: ErrorSurface } {
  if (source === 'uncaughtException') return { level: 'loud', surface: 'process' }
  if (source === 'unhandledRejection') return { level: 'soft', surface: 'process' }
  if (source === 'renderer' || source === 'main') return { level: 'loud', surface: source }
  if (source === 'server-exit') return { level: 'loud', surface: 'process' }
  switch (scope) {
    case 'turn': return { level: 'loud', surface: 'loop' }
    case 'wake': return { level: 'loud', surface: 'wake' }
    case 'send': case 'outbox': return { level: 'loud', surface: 'send' }
    case 'push': return { level: 'soft', surface: 'push' }
    case 'merge': return { level: 'loud', surface: 'job' }
    case 'http': return { level: 'soft', surface: 'http' }
    case 'client': return { level: 'soft', surface: 'client' }
    default: return { level: 'soft', surface: 'server' }
  }
}
const isCrash = (r: Pick<ErrorRecord, 'source'>): boolean => r.source === 'uncaughtException' || r.source === 'renderer' || r.source === 'main' || r.source === 'server-exit'

export interface ErrorRecord {
  ts: string
  source: string
  scope: string
  level: ErrorLevel
  surface: ErrorSurface
  msg: string
  botId?: string
  stack?: string
}

const recent: ErrorRecord[] = []
const MAX = 100
/** Light copies (no stack) for 24 h counts: a burst of noise must not evict the crashes from the totals. */
type Stat = Pick<ErrorRecord, 'ts' | 'source' | 'level' | 'surface'>
const stats: Stat[] = []
const STATS_MAX = 2000
const stat = (r: ErrorRecord): Stat => ({ ts: r.ts, source: r.source, level: r.level, surface: r.surface })

/** Things that are not errors (reconnects). ponytail: in-memory, reset on restart; persist if trends across restarts matter. */
const counters = new Map<string, number>()
export function countEvent(name: string, n = 1): void { counters.set(name, (counters.get(name) ?? 0) + n) }
export const eventCount = (name: string): number => counters.get(name) ?? 0
export const startedAt = Date.now()
let root = ''

/** errors.jsonl moves to errors.jsonl.1 past this size at write time; startup reads at most the last TAIL bytes. */
export const ERRORS_MAX_BYTES = 5 * 1024 * 1024
export const ERRORS_TAIL_BYTES = 512 * 1024

/** The last `max` bytes of a file as whole lines, '' when it does not exist. Other read errors are logged, not swallowed. */
export function readTail(file: string, max: number): { text: string; size: number } {
  let fd = -1
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    const len = Math.min(size, max)
    const buf = Buffer.alloc(len)
    fs.readSync(fd, buf, 0, len, size - len)
    const text = buf.toString('utf8')
    return { text: size > max ? text.slice(text.indexOf('\n') + 1) : text, size } // a cut tail starts mid-line: drop that line
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('errors', `could not read ${path.basename(file)}: ${(e as Error).message}`)
    return { text: '', size: 0 }
  } finally { if (fd >= 0) try { fs.closeSync(fd) } catch { /* closed */ } }
}

export function initErrors(dataRoot: string): void {
  root = !dataRoot || dataRoot === ':memory:' ? '' : dataRoot
  if (!root) return
  try { // crashes from before a restart stay visible
    const f = path.join(root, 'logs', 'errors.jsonl')
    const active = readTail(f, ERRORS_TAIL_BYTES)
    const older = active.size < ERRORS_TAIL_BYTES ? readTail(`${f}.1`, ERRORS_TAIL_BYTES - active.size).text : '' // right after a rotation the active file is short
    const lines = `${older}${older && !older.endsWith('\n') ? '\n' : ''}${active.text}`.split('\n')
    const seeded: ErrorRecord[] = []
    for (let i = lines.length - 1; i >= 0 && seeded.length < STATS_MAX; i--) {
      try {
        const o = JSON.parse(lines[i]) as ErrorRecord & { fields?: { stack?: unknown } }
        if (typeof o?.ts !== 'string' || typeof o.msg !== 'string') continue
        const stack = typeof o.fields?.stack === 'string' ? redact(o.fields.stack) : undefined
        const d = classify(String(o.source), String(o.scope)) // old lines have no level/surface
        const level = (ERROR_LEVELS as readonly string[]).includes(o.level) ? o.level : d.level
        const surface = (ERROR_SURFACES as readonly string[]).includes(o.surface) ? o.surface : d.surface
        seeded.push({ ts: o.ts, source: String(o.source), scope: String(o.scope), level, surface, msg: redact(o.msg), ...(o.botId ? { botId: o.botId } : {}), ...(stack ? { stack } : {}) })
      } catch { /* skip bad line */ }
    }
    recent.splice(0, recent.length, ...seeded.slice(0, MAX))
    stats.splice(0, stats.length, ...seeded.map(stat))
    for (const r of seeded.slice().reverse()) countRepeat(r, Date.parse(r.ts)) // oldest first; a restart keeps the count
  } catch { /* no file yet */ }
}

/**
 * Soft errors are log-only, so a failure that repeats (memory capture, indexing, STT) never reaches the owner. This counts
 * (scope, message) pairs over the last 24 h; Health turns a pair seen REPEAT_AT+ times into one finding per scope.
 * ponytail: in-memory plus the seeded jsonl; messages that embed ids or times count as different pairs.
 */
export const REPEAT_AT = 3
const REPEAT_MS = 24 * 3_600_000
const REPEAT_KEYS_MAX = 500
const repeats = new Map<string, { scope: string; msg: string; ts: number[] }>()
let onRepeat: (() => void) | null = null
/** Called when a pair first reaches REPEAT_AT (Health re-checks). Returns an unsubscribe. */
export function watchRepeats(fn: () => void): () => void { onRepeat = fn; return () => { if (onRepeat === fn) onRepeat = null } }

function countRepeat(r: Pick<ErrorRecord, 'scope' | 'msg' | 'level'>, at: number): void {
  if (r.level !== 'soft' || Number.isNaN(at)) return // loud ones already reach the owner; silent ones are meant to stay in the log
  const key = `${r.scope}\0${r.msg}`
  const e = repeats.get(key) ?? { scope: r.scope, msg: r.msg, ts: [] }
  e.ts = e.ts.filter((t) => at - t <= REPEAT_MS)
  e.ts.push(at)
  repeats.delete(key); repeats.set(key, e) // most recent last
  if (repeats.size > REPEAT_KEYS_MAX) repeats.delete(repeats.keys().next().value!)
  if (e.ts.length === REPEAT_AT) try { onRepeat?.() } catch { /* a listener must not break the caller */ }
}

/** One entry per scope: its most repeated message, for pairs seen REPEAT_AT+ times in the last 24 h. Clears itself 24 h after the last one. */
export function repeatedErrors(now = Date.now()): { scope: string; msg: string; count: number }[] {
  const best = new Map<string, { scope: string; msg: string; count: number }>()
  for (const e of repeats.values()) {
    const count = e.ts.filter((t) => now - t <= REPEAT_MS).length
    if (count >= REPEAT_AT && count > (best.get(e.scope)?.count ?? 0)) best.set(e.scope, { scope: e.scope, msg: e.msg, count })
  }
  return [...best.values()]
}

export function clearErrors(): void { recent.length = 0; stats.length = 0; counters.clear(); repeats.clear() }
export function recentErrors(): ErrorRecord[] { return recent.slice() }

function text(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  try { return JSON.stringify(err) } catch { return String(err) }
}

/** Never throws. Newest first, capped in memory; `logs/errors.jsonl` is append-only. Rotates to errors.jsonl.1 past ERRORS_MAX_BYTES. */
export function recordError(err: unknown, ctx: { source: string; scope?: string; level?: ErrorLevel; surface?: ErrorSurface; botId?: string; fields?: Record<string, unknown> }): void {
  const scope = ctx.scope ?? 'error'
  const d = classify(ctx.source, scope)
  const rec: ErrorRecord = {
    ts: new Date().toISOString(),
    source: ctx.source,
    scope,
    level: ctx.level ?? d.level,
    surface: ctx.surface ?? d.surface,
    msg: redact(text(err)),
    ...(ctx.botId ? { botId: ctx.botId } : {}),
  }
  const fields = redactDeep({ ...(err instanceof Error && err.stack ? { stack: err.stack } : {}), ...ctx.fields }) as Record<string, unknown>
  if (typeof fields.stack === 'string') rec.stack = fields.stack
  recent.unshift(rec)
  if (recent.length > MAX) recent.pop()
  stats.unshift(stat(rec))
  if (stats.length > STATS_MAX) stats.pop()
  countRepeat(rec, Date.now())
  log.error(rec.scope, rec.msg, { source: rec.source, level: rec.level, surface: rec.surface, ...(rec.botId ? { botId: rec.botId } : {}), ...fields })
  try { reporter.report(err, { source: rec.source, scope: rec.scope, ...(rec.botId ? { botId: rec.botId } : {}) }) } catch { /* a reporter must not break the caller */ }
  if (!root || !fs.existsSync(root)) return
  try {
    const logs = path.join(root, 'logs')
    fs.mkdirSync(logs, { recursive: true, mode: 0o700 })
    const f = path.join(logs, 'errors.jsonl')
    try { if (fs.statSync(f).size > ERRORS_MAX_BYTES) fs.renameSync(f, `${f}.1`) } catch { /* no file yet */ } // keeps one older generation
    if (!fs.existsSync(f)) { fs.closeSync(fs.openSync(f, 'a', 0o600)); fs.chmodSync(f, 0o600) }
    fs.appendFileSync(f, `${JSON.stringify({ ...rec, fields })}\n`)
  } catch { /* drop */ }
}

export function onUncaughtException(err: unknown): void {
  recordError(err, { source: 'uncaughtException', scope: 'process' })
  process.exit(1)
}

export function onUnhandledRejection(err: unknown): void {
  recordError(err, { source: 'unhandledRejection', scope: 'process' })
}

/** Returns an unsubscribe so tests can remove the listeners. */
export function installProcessHandlers(): () => void {
  process.on('uncaughtException', onUncaughtException)
  process.on('unhandledRejection', onUnhandledRejection)
  return () => {
    process.off('uncaughtException', onUncaughtException)
    process.off('unhandledRejection', onUnhandledRejection)
  }
}

/** A background wake / boot sweep failed: record it (redacted) and tell the owner in plain words. Stable id per (agent, what), so repeats replace. Never throws. */
export function notifyFailure(ctx: Ctx, o: { id: string; agentId?: string; title: string; summary: string; source: string; err: unknown; scope?: string }): void {
  recordError(o.err, { source: o.source, scope: o.scope ?? 'wake', ...(o.agentId ? { botId: o.agentId } : {}) })
  try { ctx.inbox.publish({ id: o.id, pluginId: 'core', agentId: o.agentId ?? '', kind: 'info', title: o.title, summary: o.summary, href: o.agentId ? `chat/${o.agentId}` : 'inbox', actionable: false }) } catch { /* inbox down: the error is already recorded */ }
}

/** The bot could not be told a background job / worker finished. */
export function wakeFailed(ctx: Ctx, agentId: string, what: string, e: unknown): void {
  const bot = ctx.agents?.get(agentId)?.name
  notifyFailure(ctx, { id: `wake-failed:${agentId}:${what}`.slice(0, 200), agentId, title: 'Background job result not delivered', summary: `${what} finished but ${bot ?? 'the Bot'} couldn't be told. Ask it for the result.`, source: 'wake', err: e })
}

/** Where a wake for work started in `sessionId` goes: that thread while a plugin (a mission step, a lead thread) owns it, else the Bot's open chat (nothing). */
export const wakeAt = (ctx: Ctx, agentId: string, sessionId?: string): { sessionId?: string } => {
  const a = ctx.agents?.get(agentId)
  return a && sessionId && sessionId !== a.currentSessionId && ctx.plugins.list().some((p) => p.ownsSession?.(ctx, sessionId)) ? { sessionId } : {}
}

/** When this Bot's background turn could run again (ms), or 0 when it can run now: its model is the Claude plan and the plan ran out. Such a turn waits for the reset instead of failing. */
export const wakeLimitedUntil = (ctx: Ctx, agentId: string, source = 'routine'): number => {
  const a = ctx.agents?.get(agentId)
  return !a || a.kind !== 'bot' ? 0 : ctx.claude?.limitedUntil?.(ctx.settings.modelFor(unattendedAgent(ctx, a, source)), source) ?? 0
}
const resetAt = (t: number): string => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
/** `again`: false for a paused routine, which nothing starts at the reset. */
export const planWaitText = (t: number, again = true): string => `The Claude plan is out until about ${resetAt(t)}. ${again ? 'It runs again by itself after that; nothing' : 'Nothing'} was charged.`

/** Can this Bot's model take a turn nobody at the keyboard started? Crews, unknown ids and clients that don't say count as yes. */
export const wakeRuns = (ctx: Ctx, agentId: string, source = 'agent'): boolean => {
  const a = ctx.agents?.get(agentId)
  return !a || a.kind !== 'bot' || ctx.claude?.runsUnattended?.(ctx.settings.modelFor(unattendedAgent(ctx, a, source)), source) !== false
}

/**
 * Show `text` in the Bot's chat instead of waking it. A `notice` renders as plain text, is never in the model's message history
 * and is excluded from recall, so untrusted text cannot pass for the Bot's own words. `noteForBot` is its next-turn heads-up.
 */
export function postInstead(ctx: Ctx, agentId: string, text: string, noteForBot?: string): void {
  const a = ctx.agents.get(agentId)
  if (!a) return
  ctx.tx.add(a.id, a.currentSessionId, { kind: 'notice', text })
  ctx.agents.update(a.id, { markedUnread: true }); ctx.agents.touch(a.id) // the rail's dot
  ctx.audit.log('wake_posted', a.id, { chars: text.length })
  if (noteForBot) ctx.suggestions.addNotice(a.id, noteForBot)
}

/** Last-24h numbers for the health summary, from the in-memory stats. */
export function errorStats(now = Date.now(), windowMs = 24 * 3_600_000): { bySurface: Record<string, number>; byLevel: Record<string, number>; crashes: number; total: number } {
  const bySurface: Record<string, number> = {}
  const byLevel: Record<string, number> = {}
  let crashes = 0
  let total = 0
  for (const r of stats) {
    if (!(now - Date.parse(r.ts) <= windowMs)) continue // also skips an unparseable ts
    total++
    bySurface[r.surface] = (bySurface[r.surface] ?? 0) + 1
    byLevel[r.level] = (byLevel[r.level] ?? 0) + 1
    if (isCrash(r)) crashes++
  }
  return { bySurface, byLevel, crashes, total }
}
