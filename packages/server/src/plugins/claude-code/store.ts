import { EventEmitter } from 'node:events'
import { log } from '../../log.js';
import { redactSecrets } from '../../redact.js'
import { DEFAULT_CODE_PERMISSIONS } from '@boathouse/protocol'
import { codeEventText, termAppend, termIsPty } from './term.js'
import type { CodeCardData, CodeConfig, CodeEvent, CodeMergeJob, CodePermissions, CodeRepo, CodeSession } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'

/** The stored record: a CodeSession plus private bookkeeping that never leaves the server. */
export type Rec = CodeSession & { cardId?: string; stderrTail?: string; parent?: { agentId: string; name?: string; sessionId?: string }; lastBrief?: string; turnId?: string; pendingNotes?: string[]; /** "Always allow for this session" keys (prompts.allowKeys). */ allow?: string[]; /** One-shot grants (callKey) from approved post-restart resume cards; the retried identical call consumes one. */ once?: string[]; /** Bot-answered cards (entry ids) that stop being overridable when the session ends. */ decidedCards?: string[]; /** Started or steered from a tainted turn (untrusted content read): prompts never auto-allow its Bash and its report keeps the parent tainted. */ tainted?: boolean; /** When the current turn began (watchdog cap). */ turnAt?: number; /** The pty's pid, so a restart can reap an orphan. */ pid?: number }
/** Every session event, for claude_code_wait: (sessionId, event). */
export const codeBus = new EventEmitter().setMaxListeners(0)
export const sessions = (ctx: Ctx) => ctx.store<Rec>('claude_code_sessions')
export const merges = (ctx: Ctx) => ctx.store<CodeMergeJob>('claude_code_merges')
const configs = (ctx: Ctx) => ctx.store<CodeConfig & { id: string }>('claude_code_config')
/** Missing origin on an old record is 'agent'. 'user' is only an explicit hand-open. */
export const originOf = (s: { origin?: string }): 'user' | 'agent' => (s.origin === 'user' ? 'user' : 'agent')
export const pub = ({ cardId: _c, stderrTail: _s, pendingNotes: _n, ...s }: Rec): CodeSession => ({ ...s, origin: originOf(s) })

export const DEFAULT_CONFIG: CodeConfig = { repos: [], maxBudgetUsd: 10, idleCloseMin: 30, stallMin: 5, turnCapMin: 120, auth: 'cli', interactive: true }
export const config = (ctx: Ctx): CodeConfig & { permissions: CodePermissions } => {
  const { id: _id, ...c } =  (configs(ctx).get('main') ?? { id: 'main' }) as Partial<CodeConfig> & { id?: string }
  return { ...DEFAULT_CONFIG, ...c, permissions: { ...DEFAULT_CODE_PERMISSIONS, ...c.permissions } }
}
export const saveConfig = (ctx: Ctx, c: CodeConfig): void => void configs(ctx).put({ ...c, id: 'main' })
export const repoOf = (ctx: Ctx, idOrLabel: string): CodeRepo | undefined => config(ctx).repos.find((r) => r.id === idOrLabel || r.label === idOrLabel)

/** Test seam: the clock. */
export const env = { now: () => Date.now() }

export const cardData = (s: Rec, repoLabel: string): CodeCardData => ({
  sessionId: s.id, title: s.title, repo: repoLabel, ...(s.branch ? { branch: s.branch } : {}), state: s.state, live: s.live,
  ...(s.step ? { step: s.step } : {}),
  files: s.files.slice(0, 30), filesCount: s.files.length, costUsd: s.costUsd, turns: s.turns, startedAt: s.startedAt ?? s.createdAt,
  ...(s.endedAt ? { endedAt: s.endedAt } : {}), ...(s.waiting ? { waiting: s.waiting } : {}), ...(s.merge ? { merge: s.merge } : {}),
})
export const fallback = (s: Rec): string =>
  `Coding "${s.title}" · ${s.state} · ${s.step ?? '-'} · ${s.files.length} files · $${s.costUsd.toFixed(2)}`.slice(0, 600)

/** Post the card on first sync, update it in place afterwards. Never throws: a missing card must not break a session. */
export function syncCard(ctx: Ctx, s: Rec): void {
  try {
    const body = {
      data: cardData(s, repoOf(ctx, s.repoId)?.label ?? s.repoId), fallback: fallback(s),
      state: s.state === 'failed' ? ('failed' as const) : s.state === 'queued' || s.live ? ('active' as const) : ('done' as const),
    }
    if (s.cardId && ctx.tx.update(s.cardId, body)) return
    const a = ctx.agents.get(s.agentId)
    if (!a) return
    const e = ctx.tx.add(a.id, a.currentSessionId, { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', ...body })
    sessions(ctx).put({ ...s, cardId: e.entryId })
    s.cardId = e.entryId
  } catch (e) {
    log.error('claude-code', '[claude-code] card failed:', { extra: e instanceof Error ? e.message : e })
  }
}

export type EventBody = CodeEvent extends infer E ? (E extends unknown ? Omit<E, 'seq' | 'at'> : never) : never
const KEEP = 5000

export function addEvent(ctx: Ctx, sessionId: string, ev: EventBody): CodeEvent {
  const seq = ((ctx.db.prepare('SELECT MAX(seq) m FROM claude_code_events WHERE session_id=?').get(sessionId) as { m: number | null }).m ?? 0) + 1
  const full = { ...ev, seq, at: env.now() } as CodeEvent
  const json = redactSecrets(ctx.vault?.scrubAll?.(JSON.stringify(full)) ?? JSON.stringify(full)) // token shapes too, not only vault values: output can cat a .env
  ctx.db.prepare('INSERT INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)').run(sessionId, seq, json)
  if (seq > KEEP) ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=? AND seq<=?').run(sessionId, seq - KEEP)
  const safe = JSON.parse(json) as CodeEvent
  if (!termIsPty(ctx, sessionId)) termAppend(ctx, sessionId, codeEventText(safe))
  codeBus.emit('event', sessionId, safe)
  return safe
}
export const events = (ctx: Ctx, sessionId: string, after = 0, limit = 200): CodeEvent[] =>
  (ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=? AND seq>? ORDER BY seq LIMIT ?').all(sessionId, after, limit) as { data: string }[]).map((r) => JSON.parse(r.data))
