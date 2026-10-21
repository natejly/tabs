import type { Canvas, CanvasVersion } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { uid } from '../../util.js'

export const canvases = (ctx: Ctx) => ctx.store<Canvas>('canvases')
export const versions = (ctx: Ctx) => ctx.store<CanvasVersion>('canvas_versions')

export const MAX_HTML = 1_048_576, MAX_OPS = 50, KEEP_VERSIONS = 50
export type CanvasOp = { op: 'str_replace'; old: string; new: string } | { op: 'set_title'; title: string } | { op: 'replace_all'; html: string }

export const CANVAS_GUIDE = `Canvases: live html pages the owner opens beside the chat (canvas_create, canvas_edit).
- Build one self-contained html file. Load libraries only from cdnjs.cloudflare.com, cdn.jsdelivr.net or unpkg.com, pinned to exact versions.
- Embed any data in the page; canvases cannot make network requests.
- Change an existing canvas with canvas_edit and str_replace, not by recreating it.
- Use canvases for anything interactive or visual; use write_document for prose.`

export const MAX_TITLE = 200
const title200 = (t: unknown) => {
  const s = str(t, 'title')
  if (s.length > MAX_TITLE) throw new Error(`title is too long (max ${MAX_TITLE} chars)`)
  return s
}
const big = (html: string) => {
  if (Buffer.byteLength(html) > MAX_HTML) throw new Error(`html is too large (max ${MAX_HTML} bytes)`)
  return html
}

/** Atomic: returns the new state or throws, never a partial edit. */
export function applyOps(html: string, title: string, ops: CanvasOp[]): { html: string; title: string } {
  if (!Array.isArray(ops) || !ops.length) throw new Error('"ops" must be a non-empty array')
  if (ops.length > MAX_OPS) throw new Error(`At most ${MAX_OPS} ops per call (got ${ops.length})`)
  ops.forEach((o, i) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(`Op ${i + 1}: must be an object like {"op":"str_replace","old":"..","new":".."}`)
    if (o.op === 'str_replace') {
      const old = str(o.old, 'old')
      const n = old ? html.split(old).length - 1 : 0
      if (n !== 1) throw new Error(`Op ${i + 1}: "old" ${n ? `matches ${n} times` : 'not found'}; it must match exactly once. Add surrounding context or re-read the canvas.`)
      html = html.replace(old, () => str(o.new, 'new'))
    } else if (o.op === 'set_title') title = title200(o.title)
    else if (o.op === 'replace_all') html = str(o.html, 'html')
    else throw new Error(`Op ${i + 1}: unknown op "${(o as { op: unknown }).op}"`)
  })
  return { html: big(html), title }
}

/** Bumps the version, stores the version row (id `${canvasId}:${version}`, agentId = canvasId), prunes, announces. */
export function writeVersion(ctx: Ctx, canvas: Canvas, author: 'agent' | 'owner'): Canvas {
  const now = Date.now()
  const next = ctx.db.transaction(() => {
    const n = canvases(ctx).put({ ...canvas, title: title200(canvas.title), version: canvas.version + 1, updatedAt: now })
    versions(ctx).put({ id: `${n.id}:${n.version}`, agentId: n.id, canvasId: n.id, version: n.version, html: n.html, title: n.title, createdAt: now, author })
    for (const v of versions(ctx).list(n.id).slice(0, -KEEP_VERSIONS)) versions(ctx).del(v.id)
    return n
  })()
  ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version })
  return next
}

export function restoreVersion(ctx: Ctx, canvasId: string, version: number): Canvas {
  const c = canvases(ctx).get(canvasId)
  if (!c) throw new Error('No such canvas')
  const v = versions(ctx).get(`${canvasId}:${version}`)
  if (!v) throw new Error(`No such version ${version}`)
  return writeVersion(ctx, { ...c, html: v.html, title: v.title }, 'owner')
}

export function deleteCanvas(ctx: Ctx, id: string): boolean {
  if (!canvases(ctx).del(id)) return false
  versions(ctx).delByAgent(id)
  ctx.hub.publish('canvas', { type: 'deleted', id })
  return true
}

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
    async run(i, c) {
      const now = Date.now()
      const source = [...c.turn.sources][0]
      const cv = writeVersion(c.ctx, { id: uid(), agentId: c.t.agent.id, title: title200(i.title), version: 0, html: big(str(i.html, 'html')), createdAt: now, updatedAt: now, ...(source ? { source } : {}) }, 'agent')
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
    async run(i, c) {
      const cv = find(c, i.id)
      const ops = i.ops as CanvasOp[]
      const base = i.baseVersion
      if (typeof base !== 'number' || !Number.isInteger(base) || base < 1) throw new Error('"baseVersion" must be a positive integer (the version from canvas_read)')
      if (!Array.isArray(ops) || !ops.length) throw new Error('"ops" must be a non-empty array')
      const stale = `Canvas is at version ${cv.version} (you sent ${base}). Call canvas_read for the current html, then retry.`
      if (base !== cv.version && !ops.every((o) => o?.op === 'str_replace')) throw new Error(stale)
      let out
      try {
        out = applyOps(cv.html, cv.title, ops)
      } catch (e) {
        throw base !== cv.version ? new Error(stale) : e
      }
      const source = [...c.turn.sources][0] ?? cv.source
      const next = writeVersion(c.ctx, { ...cv, ...out, ...(source ? { source } : {}) }, 'agent')
      card(c, next)
      return `Edited canvas ${next.id} (version ${next.version})`
    },
  },
  {
    name: 'canvas_read',
    description: 'Read the current version and html of a canvas.',
    properties: { id: S('Canvas id') },
    required: ['id'],
    summary: (i) => `Read canvas ${i.id}`,
    async run(i, c) {
      const cv = find(c, i.id)
      if (cv.source) (c.turn.tainted = true, c.turn.sources.add(cv.source))
      return `version ${cv.version}\n${cv.html}`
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
