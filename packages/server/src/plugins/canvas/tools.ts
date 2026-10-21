import type { Canvas } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { readRange, RANGE_PROPS } from '../../tools/range.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { uid } from '../../util.js'
import { changeField, unavailable } from '../files/change.js'
import { MAX_OPS, versioned, type Op } from '../versioned.js'

export const MAX_HTML = 1_048_576
const V = versioned<Canvas>({ noun: 'canvas', items: 'canvases', vers: 'canvas_versions', body: 'html', title: 'title', titleOp: 'set_title', idKey: 'canvasId', maxBody: MAX_HTML, readTool: 'canvas_read' })
export const canvases = V.items, versions = V.versions, deleteCanvas = V.remove, restoreVersion = V.restore, writeVersion = V.write, canvasRoutes = V.routes
export type CanvasOp = { op: 'str_replace'; old: string; new: string } | { op: 'set_title'; title: string } | { op: 'replace_all'; html: string }
export const applyOps = (html: string, title: string, ops: CanvasOp[]) => { const r = V.applyOps(html, title, ops as Op[]); return { html: r.body, title: r.title } }

export const CANVAS_GUIDE = `Canvases: live html pages the owner opens beside the chat (canvas_create, canvas_edit).
- Build one self-contained html file. Load libraries only from cdnjs.cloudflare.com, cdn.jsdelivr.net or unpkg.com, pinned to exact versions.
- Embed any data in the page; canvases cannot make network requests.
- Change an existing canvas with canvas_edit and str_replace, not by recreating it.
- Use canvases for anything interactive or visual; use write_document for prose.`

/** Boot, once: Bots that could write documents get the canvas plugin. */
export function migrateCanvas(ctx: Ctx): void {
  if (kvGet(ctx.db, 'canvas.migrated')) return
  for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins?.includes('docs') && !a.plugins.includes('canvas')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'canvas'] })
  kvSet(ctx.db, 'canvas.migrated', '1')
}

const find = (c: ToolCtx, id: unknown): Canvas => {
  const cv = canvases(c.ctx).get(str(id, 'id'))
  if (!cv || cv.agentId !== c.t.agent.id) throw new Error('No such canvas')
  return cv
}
const card = (c: ToolCtx, cv: Canvas) => c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'artifact', type: 'canvas', id: cv.id, title: cv.title, version: cv.version }, c.t.author)

export const canvasTools: ToolDef[] = [
  {
    name: 'canvas_create',
    description: 'Create a live html canvas the owner can open beside the chat. Returns its id; change it later with canvas_edit.',
    properties: { title: S('Canvas title'), html: S('Full self-contained html document') },
    required: ['title', 'html'],
    summary: (i) => `Create canvas "${i.title}"`,
    async present(_ctx, i) {
      return { title: `Create canvas ${String(i.title)}?`, fields: [changeField('', String(i.html ?? ''))] }
    },
    async run(i, c) {
      const now = Date.now()
      const source = [...c.turn.sources][0]
      const cv = writeVersion(c.ctx, { id: uid(), agentId: c.t.agent.id, title: str(i.title, 'title'), version: 0, html: str(i.html, 'html'), createdAt: now, updatedAt: now, ...(source ? { source } : {}) }, 'agent')
      card(c, cv)
      return `Created canvas ${cv.id} (version 1)`
    },
  },
  {
    name: 'canvas_edit',
    description: `Edit a canvas in place with up to ${MAX_OPS} ops, applied all-or-nothing: str_replace {old,new} (old must match exactly once), set_title {title}, replace_all {html}. baseVersion is the version you last saw; if it is stale, unique str_replace ops still apply.`,
    properties: {
      id: S('Canvas id'),
      baseVersion: { type: 'number', description: 'Version you based the edit on' },
      ops: { type: 'array', description: 'Ops in order', items: { type: 'object' } },
    },
    required: ['id', 'baseVersion', 'ops'],
    summary: (i) => `Edit canvas ${i.id}`,
    async present(ctx, i, o) {
      const id = String(i.id)
      const cv = canvases(ctx).get(id)
      if (!cv || cv.agentId !== o.agent.id) return unavailable('canvas', id, 'no such canvas')
      try {
        const out = V.edit(cv, i.baseVersion, i.ops as Op[])
        return { title: `Edit canvas ${cv.title}?`, fields: [...(out.title !== cv.title ? [{ label: 'New title', value: out.title }] : []), changeField(cv.html, out.body)] }
      } catch (e) { return unavailable('canvas', id, e instanceof Error ? e.message : 'invalid edit') }
    },
    async run(i, c) {
      const cv = find(c, i.id)
      const out = V.edit(cv, i.baseVersion, i.ops as Op[])
      const source = [...c.turn.sources][0] ?? cv.source
      const next = writeVersion(c.ctx, { ...cv, html: out.body, title: out.title, ...(source ? { source } : {}) }, 'agent')
      card(c, next)
      return `Edited canvas ${next.id} (version ${next.version})`
    },
  },
  {
    name: 'canvas_read',
    description: 'Read the current version and html of a canvas. Optional from/to (1-based inclusive lines) or heading read just that part.',
    properties: { id: S('Canvas id'), ...RANGE_PROPS },
    required: ['id'],
    summary: (i) => `Read canvas ${i.id}`,
    async run(i, c) {
      const cv = find(c, i.id)
      if (cv.source) (c.turn.tainted = true, c.turn.sources.add(cv.source))
      const r = readRange(cv.html, i)
      return `version ${cv.version}${r.note ? ` (${r.note})` : ''}\n${r.body}`
    },
  },
  {
    name: 'canvas_list',
    description: 'List your canvases: id, title, version, last update.',
    properties: {},
    required: [],
    summary: () => 'List canvases',
    async run(_i, c) {
      return canvases(c.ctx).list(c.t.agent.id).map((x) => `${x.id} · ${x.title} · v${x.version} · ${new Date(x.updatedAt).toISOString()}`).join('\n') || 'No canvases.'
    },
  },
]
