import { log } from './log.js';
import fs from 'node:fs'
import path from 'node:path'
import { redactSecrets, redactValue } from './redact.js'
import type { Ctx } from './ctx.js'

/** Plug a service in later (`setErrorReporter`). The default does nothing. */
export interface ErrorReporter {
  report(err: unknown, ctx?: Record<string, unknown>): void
}

const noop: ErrorReporter = { report() {} }
let reporter: ErrorReporter = noop
export function setErrorReporter(r: ErrorReporter | null): void { reporter = r ?? noop }

export interface ErrorRecord {
  ts: string
  source: string
  scope: string
  msg: string
  botId?: string
  stack?: string
}

const recent: ErrorRecord[] = []
const MAX = 100
let root = ''

export function initErrors(dataRoot: string): void {
  root = !dataRoot || dataRoot === ':memory:' ? '' : dataRoot
  if (!root) return
  try { // crashes from before a restart stay visible
    const lines = fs.readFileSync(path.join(root, 'logs', 'errors.jsonl'), 'utf8').split('\n')
    const seeded: ErrorRecord[] = []
    for (let i = lines.length - 1; i >= 0 && seeded.length < MAX; i--) {
      try {
        const o = JSON.parse(lines[i]) as ErrorRecord & { fields?: { stack?: unknown } }
        if (typeof o?.ts !== 'string' || typeof o.msg !== 'string') continue
        const stack = typeof o.fields?.stack === 'string' ? redactSecrets(o.fields.stack) : undefined
        seeded.push({ ts: o.ts, source: String(o.source), scope: String(o.scope), msg: redactSecrets(o.msg), ...(o.botId ? { botId: o.botId } : {}), ...(stack ? { stack } : {}) })
      } catch { /* skip bad line */ }
    }
    recent.splice(0, recent.length, ...seeded)
  } catch { /* no file yet */ }
}

export function clearErrors(): void { recent.length = 0 }
export function recentErrors(): ErrorRecord[] { return recent.slice() }

function text(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  try { return JSON.stringify(err) } catch { return String(err) }
}

/** Never throws. Newest first, capped in memory; `logs/errors.jsonl` is append-only. ponytail: no rotation on the jsonl, cap the file if it grows. */
export function recordError(err: unknown, ctx: { source: string; scope?: string; botId?: string; fields?: Record<string, unknown> }): void {
  const rec: ErrorRecord = {
    ts: new Date().toISOString(),
    source: ctx.source,
    scope: ctx.scope ?? 'error',
    msg: redactSecrets(text(err)),
    ...(ctx.botId ? { botId: ctx.botId } : {}),
  }
  const fields = redactValue({ ...(err instanceof Error && err.stack ? { stack: err.stack } : {}), ...ctx.fields }) as Record<string, unknown>
  if (typeof fields.stack === 'string') rec.stack = fields.stack
  recent.unshift(rec)
  if (recent.length > MAX) recent.pop()
  log.error(rec.scope, rec.msg, { source: rec.source, ...(rec.botId ? { botId: rec.botId } : {}), ...fields })
  try { reporter.report(err, { source: rec.source, scope: rec.scope, ...(rec.botId ? { botId: rec.botId } : {}) }) } catch { /* a reporter must not break the caller */ }
  if (!root || !fs.existsSync(root)) return
  try {
    const logs = path.join(root, 'logs')
    fs.mkdirSync(logs, { recursive: true, mode: 0o700 })
    const f = path.join(logs, 'errors.jsonl')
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
