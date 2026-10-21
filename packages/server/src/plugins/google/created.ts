import type { LibraryItem } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { account } from './client.js'

export const DOC_MIME = 'application/vnd.google-apps.document'
export const SHEET_MIME = 'application/vnd.google-apps.spreadsheet'
const URL_OF: Record<string, (id: string) => string> = {
  [DOC_MIME]: (id) => `https://docs.google.com/document/d/${id}/edit`,
  [SHEET_MIME]: (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`,
}

/** A Google file a Bot made or changed through the google tools. Kept so the Library can list it without asking Google. */
export interface Created {
  id: string
  agentId?: string
  title: string
  mime: string
  url: string
  account?: string
  createdAt: number
  updatedAt: number
  action: 'created' | 'edited'
}
export const created = (ctx: Ctx) => ctx.store<Created>('google_created')

/** Upsert by file id: a later edit keeps the first title (unless one is given) and moves updatedAt. */
export function recordCreated(ctx: Ctx, agentId: string | undefined, f: { id: string; title?: string; mime: string; url?: string; action: Created['action']; at?: number }): void {
  if (!f.id) return
  const old = created(ctx).get(f.id)
  const at = f.at ?? Date.now()
  created(ctx).put({
    id: f.id, ...(old?.agentId ?? agentId ? { agentId: old?.agentId ?? agentId } : {}), title: f.title || old?.title || (f.mime === SHEET_MIME ? 'Google Sheet' : 'Google Doc'), mime: f.mime,
    url: f.url || old?.url || URL_OF[f.mime]!(f.id), ...(account(ctx)?.email ? { account: account(ctx)!.email } : {}),
    createdAt: old?.createdAt ?? at, updatedAt: at, action: old?.action === 'created' ? 'created' : f.action,
  })
}

export const libraryItems = (ctx: Ctx, q: { agentId?: string }): LibraryItem[] =>
  created(ctx).list(q.agentId).map((g) => ({
    id: g.id, pluginId: 'google', ...(g.agentId ? { agentId: g.agentId } : {}), kind: 'google' as const, title: g.title, mime: g.mime,
    createdAt: g.createdAt, updatedAt: g.updatedAt, author: 'bot' as const, external: { url: g.url, provider: 'google' as const, ...(g.account ? { account: g.account } : {}) },
  }))

/** Past docs_create / sheets_create calls in the transcript, once. Safe to run again: it upserts by file id. */
export function backfillCreated(ctx: Ctx): void {
  if (kvGet(ctx.db, 'google.created.backfilled')) return
  const rows = ctx.db
    .prepare(`SELECT data FROM entries WHERE kind='tool_call' AND json_extract(data,'$.body.name') IN ('docs_create','sheets_create') AND json_extract(data,'$.body.status')='done'`)
    .all() as { data: string }[]
  for (const r of rows) {
    try {
      const e = JSON.parse(r.data) as { agentId: string; createdAt: number; body: { name: string; input?: { title?: string }; output?: string } }
      const o = JSON.parse(e.body.output ?? '') as { id?: string; title?: string; url?: string }
      if (typeof o.id !== 'string' || !o.id) continue
      recordCreated(ctx, e.agentId, { id: o.id, title: o.title ?? e.body.input?.title, mime: e.body.name === 'docs_create' ? DOC_MIME : SHEET_MIME, url: typeof o.url === 'string' && o.url.startsWith('https://docs.google.com/') ? o.url : undefined, action: 'created', at: e.createdAt })
    } catch { /* an unparseable old card is skipped */ }
  }
  kvSet(ctx.db, 'google.created.backfilled', '1')
}
