import path from 'node:path'
import { STAGE_OPEN_PANELS, type StageOpen } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import type { Rec } from '../claude-code/store.js'

/** One agent can fill the owner's strip only this fast. */
const MAX = 6, WINDOW_MS = 60_000
const recent = new CtxWeakMap<Map<string, number[]>>()

/** Sends the tab to the owner's open windows. Throws when this agent opened too many in the last minute. */
export function publishTab(ctx: Ctx, o: StageOpen): void {
  const m = recent.get(ctx) ?? recent.set(ctx, new Map()).get(ctx)!, now = Date.now()
  const at = (m.get(o.agentId) ?? []).filter((t) => now - t < WINDOW_MS)
  if (at.length >= MAX) throw new Error(`You opened ${MAX} tabs in the last minute. Tell the owner about the rest in words, or wait.`)
  m.set(o.agentId, [...at, now])
  ctx.hub.publish('stageopen', o)
}

export const SESSION_VIEWS = { session: 'Session', diff: 'Diff', terminal: 'Terminal', files: 'Files', pull_request: 'Pull request' } as const
export type SessionView = keyof typeof SESSION_VIEWS
export const isSessionView = (w: unknown): w is SessionView => typeof w === 'string' && Object.hasOwn(SESSION_VIEWS, w)

/** A path inside the session's folder, relative to it. The file tab re-checks it when it reads. */
export function relIn(cwd: string, p: string): string {
  const rel = path.relative(cwd, path.resolve(cwd, p))
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`"${p.slice(0, 120)}" is not a file inside this session's folder.`)
  return rel.split(path.sep).join('/')
}

/** The tab for a coding session or one view of it (`file`: one file of its folder). */
export function sessionTab(s: Pick<Rec, 'id' | 'title' | 'cwd' | 'scratch' | 'result'>, what: SessionView, file?: string): Omit<StageOpen, 'agentId'> {
  if (what === 'files' && file) { const rel = relIn(s.cwd ?? '/', file); return { kind: 'codeview', ref: `file:${s.id}:${rel}`, title: `${path.posix.basename(rel)} · ${s.title}` } }
  if (what === 'session') return { kind: 'code', ref: s.id, title: s.title }
  if (what === 'diff' && s.scratch) throw new Error('A scratch session has no diff.')
  if (what === 'pull_request' && !s.result?.pr) throw new Error('This session has no pull request yet.')
  return { kind: 'codeview', ref: `${what === 'pull_request' ? 'pr' : what}:${s.id}`, title: `${SESSION_VIEWS[what]} · ${s.title}` }
}

/** A web address the agent may open as a tab: http(s) only, no login in the address; a bare port ("3000" or ":3000") is that port on this computer. */
export function webAddress(raw: unknown): string {
  let v = typeof raw === 'string' ? raw.trim() : ''
  if (/^:?\d{2,5}$/.test(v)) v = `http://localhost:${v.replace(':', '')}`
  else if (v && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `${/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(v) ? 'http' : 'https'}://${v}`
  let u: URL
  try { u = new URL(v) } catch { throw new Error('"url" is a web address (https://example.com) or a local port (3000).') }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https addresses open as a tab.')
  if (u.username || u.password) throw new Error('The address must not carry a login.')
  if (u.href.length > 2048) throw new Error('That address is too long.')
  return u.href
}

export function panelTab(agentId: string, name: string | undefined): Omit<StageOpen, 'agentId'> {
  const p = STAGE_OPEN_PANELS.find((x) => x.toLowerCase() === name?.trim().toLowerCase()) ?? (name?.trim().toLowerCase() === 'coding' ? 'Sessions' : undefined)
  if (!p) throw new Error(`Panels you can open: ${STAGE_OPEN_PANELS.join(', ')}.`)
  return { kind: 'pane', ref: p, title: p === 'Sessions' ? 'Coding' : p }
}
