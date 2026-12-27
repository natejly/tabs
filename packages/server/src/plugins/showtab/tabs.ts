import crypto from 'node:crypto'
import type { Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'

/** One tab as the app reports it to a coding session's agent: what it is, where it sits, and the `id` focus and close take. */
export interface TabInfo { id: string; title: string; kind: string; url?: string; focused?: boolean; beside?: boolean }
const pending = new CtxWeakMap<Map<string, (t: TabInfo[]) => void>>()
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, n) : '')

/** Asks the app which tabs belong to a session (tabs live in the window, not here). null = no window answered in time. */
export function askTabs(ctx: Ctx, agentId: string, sessionId: string, ms = 2500): Promise<TabInfo[] | null> {
  const m = pending.get(ctx) ?? pending.set(ctx, new Map()).get(ctx)!
  const requestId = crypto.randomUUID()
  return new Promise((resolve) => {
    const timer = setTimeout(() => { m.delete(requestId); resolve(null) }, ms)
    m.set(requestId, (t) => { clearTimeout(timer); m.delete(requestId); resolve(t) })
    ctx.hub.publish('stageopen', { agentId, sessionId, kind: 'list', ref: requestId, title: 'tabs' })
  })
}

/** Origin and path of a web address: a query or fragment can hold a token (as sessionPages in browsermcp.ts). */
const bare = (v: unknown): unknown => { try { const u = new URL(v as string); return /^https?:$/.test(u.protocol) ? u.origin + u.pathname : v } catch { return v } }

/** The app's answer. Cleaned here: the list goes to the model. */
export function answerTabs(ctx: Ctx, requestId: string, raw: unknown): boolean {
  const done = pending.get(ctx)?.get(requestId)
  if (!done) return false
  const tabs = (Array.isArray(raw) ? raw : []).slice(0, 40).flatMap((t): TabInfo[] => {
    if (!t || typeof t !== 'object') return []
    const r = t as Record<string, unknown>
    const id = r.kind === 'browser' && typeof r.id === 'string' ? r.id.replace(/[?#].*/s, '') : r.id // a browser tab's id ends in its address
    return [{ id: clip(id, 200), title: clip(r.title, 120), kind: clip(r.kind, 30), ...(r.url ? { url: clip(bare(r.url), 300) } : {}), ...(r.focused === true ? { focused: true } : {}), ...(r.beside === true ? { beside: true } : {}) }]
  })
  done(tabs)
  return true
}

export const tabLines = (tabs: TabInfo[]): string => tabs.length
  ? tabs.map((t) => `${t.id} · ${t.title} · ${t.kind}${t.url ? ` · ${t.url}` : ''}${t.focused ? ' · in front' : ''}${t.beside ? ' · beside the session' : ''}`).join('\n')
  : 'No tabs beside this session.'

export function tabRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/showtab/tabs', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await c.req.json().catch(() => ({})) as { requestId?: unknown; tabs?: unknown }
    return c.json({ ok: typeof b.requestId === 'string' && answerTabs(ctx, b.requestId, b.tabs) })
  })
}
