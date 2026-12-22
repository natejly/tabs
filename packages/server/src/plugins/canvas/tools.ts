import fs from 'node:fs'
import type { Canvas } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { readRange, RANGE_PROPS } from '../../tools/range.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { uid } from '../../util.js'
import { parseFrontmatter } from '../../skills.js'
import { resourcePath } from '../../resources.js'
import { compiledFor, compileCanvas } from './compile.js'
import { clearRefresh } from './live.js'
import { trashCanvas } from './trash.js'
import { changeField, unavailable } from '../files/change.js'
import { dataTitle, MAX_OPS, versioned, type Op } from '../versioned.js'
import { card as fileCard, find as fileFind, taint } from '../files/tools.js'
import { readBlob } from '../../uploads/blobs.js'
import { exportCanvasPdf } from './pdf.js'
import { embedImages, mimeOf, plain, type ImageLoader } from './htmlrender.js'

export const MAX_HTML = 1_048_576
/** An html_render page (inline images included) may be this big; a TSX canvas stays under MAX_HTML. */
export const MAX_RENDER = 25 * 1_048_576
const V = versioned<Canvas>({ noun: 'canvas', items: 'canvases', vers: 'canvas_versions', body: 'html', title: 'title', titleOp: 'set_title', idKey: 'canvasId', maxBody: MAX_RENDER, readTool: 'canvas_read', extra: ['format'], trash: (ctx, id) => trashCanvas(ctx, id), versionOut: (v) => (v.format === 'tsx' ? { format: 'tsx', js: compiledFor(v.canvasId as string, v.version as number, v.html as string) } : { format: 'html' }), onRemove: (ctx, id) => { ctx.store('canvas_state').del(id); clearRefresh(ctx, id) } })
/** `deleteCanvas` removes for good (a deleted Bot, a revoked source); the owner's Delete and canvas_delete use trashCanvas. */
export const canvases = V.items, versions = V.versions, deleteCanvas = V.remove, restoreVersion = V.restore, writeVersion = V.write, canvasRoutes = V.routes
export type CanvasOp = { op: 'str_replace'; old: string; new: string } | { op: 'set_title'; title: string } | { op: 'replace_all'; html?: string; tsx?: string }
/** replace_all takes {tsx} (or legacy {html}); the body lives in `html` either way. */
const norm = (ops: unknown): Op[] => (Array.isArray(ops) ? ops.map((o) => (o?.op === 'replace_all' && o.tsx !== undefined ? { op: 'replace_all', html: o.tsx } : o)) : (ops as Op[]))
export const applyOps = (html: string, title: string, ops: CanvasOp[]) => { const r = V.applyOps(html, title, norm(ops)); return { html: r.body, title: r.title } }
/** A replace_all {tsx} turns a legacy html canvas into a tsx one. */
const fmtOf = (cv: Pick<Canvas, 'format'>, ops: unknown) => (Array.isArray(ops) && ops.some((o) => o?.op === 'replace_all' && o.tsx !== undefined) ? 'tsx' as const : cv.format)
/** Compile-check a tsx body before it is written: the error (with line:col) goes back to the agent. */
const check = (cv: Pick<Canvas, 'format'>, body: string) => { if (cv.format === 'tsx') { bigTsx(body); compileCanvas(body) } }
const bigTsx = (body: string) => { if (Buffer.byteLength(body) > MAX_HTML) throw new Error(`tsx is too large (max ${MAX_HTML} bytes)`) }
export const STATE_MAX = 65_536
export const SELF_REVIEW = 'Before you finish, self-review against the canvas_style checklist and fix issues with canvas_edit.'
const styleBody = (id: string) => parseFrontmatter(fs.readFileSync(resourcePath('docs', 'skills', `dashboard-${id}`, 'SKILL.md'), 'utf8')).body
/** The owner's selected dashboard style; custom = their prompt plus the baseline's checklist and self-review sections. */
export function canvasStyle(ctx: Ctx): string {
  const { dashboardStyle: id, dashboardStylePrompt } = ctx.settings.get()
  const custom = dashboardStylePrompt.trim()
  if (id !== 'custom' || !custom) return styleBody(id === 'custom' ? 'apple-hig' : id)
  const base = styleBody('apple-hig')
  const kept = base.split(/^(?=#{1,6} )/m).filter((s) => /^#{1,6} .*(checklist|self-review)/i.test(s))
  return `${custom}\n\n${kept.length ? kept.join('\n') : `# Baseline rules (owner's style above takes precedence)\n\n${base}`}`
}

export const CANVAS_GUIDE = `Canvases: live React pages the owner opens beside the chat (canvas_create; canvas_edit loads on demand; canvas_export_pdf saves one as a PDF in Files). Dashboards, trackers, live views, "make me a page" and anything interactive or visual are canvases, never markdown files; use write_document for prose.
- One self-contained TSX module: \`export default function Canvas()\`. Import only from "react" and "boathouse/canvas"; no network. Embed data inline.
- Kit: <Section id title defaultOpen?>, <Checkbox id label>, <Checklist id items>, <Table columns rows>, <BarChart data>, <LineChart data|series>, <Math tex block?>, useCanvasState(key, initial) (persists; stateful components need a stable \`id\`).
- Compile errors come back with line:col; fix and retry. Change a canvas with canvas_edit str_replace, not by recreating it.
- A one-off picture, diagram or mockup written as plain HTML is html_render {title, html} (check it with html_preview first), not a canvas.
- Delete a canvas with canvas_delete {id} (to the Trash for 30 days), not file_delete.
- Before writing or redesigning a canvas call canvas_style and follow it; self-review against its checklist.`

/** Boot, once: Bots that could write documents get the canvas plugin. */
export function migrateCanvas(ctx: Ctx): void {
  if (kvGet(ctx.db, 'canvas.migrated')) return
  for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins?.includes('docs') && !a.plugins.includes('canvas')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'canvas'] })
  kvSet(ctx.db, 'canvas.migrated', '1')
}

const find = (c: ToolCtx, id: unknown): Canvas => {
  const cv = canvases(c.ctx).get(str(id, 'id'))
  if (!cv || cv.agentId !== c.t.agent.id) throw new Error(`No such canvas with id "${str(id, 'id')}". Ids from memory can be stale: canvas_list shows your canvases.`)
  return cv
}
const card = (c: ToolCtx, cv: Canvas) => c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'artifact', type: 'canvas', id: cv.id, title: cv.title, version: cv.version }, c.t.author)

/** html_render's core, shared by the Bot tool below and a coding session's own (claude-code/sessiontools.ts): embed pictures, cap the size, write a version. `base` = a new version of that page. */
export function publishHtml(ctx: Ctx, o: { agentId: string; title: string; html: string; load: ImageLoader; source?: string; base?: Canvas }): { cv: Canvas; text: string } {
  const r = embedImages(o.html, o.load)
  if (Buffer.byteLength(r.html) > MAX_RENDER) throw new Error(`The page is too large (max ${MAX_RENDER / 1_048_576} MiB, pictures included)`)
  const now = Date.now()
  const src = o.source ? { source: o.source } : {}
  const cv = writeVersion(ctx, o.base ? { ...o.base, title: o.title, html: r.html, format: 'html', ...src } : { id: uid(), agentId: o.agentId, title: o.title, version: 0, html: r.html, format: 'html', createdAt: now, updatedAt: now, ...src }, 'agent')
  return { cv, text: `Published page ${cv.id} (version ${cv.version})${r.embedded ? `, ${r.embedded} picture${r.embedded === 1 ? '' : 's'} embedded` : ''}.${r.missing.length ? ` Not found or too big, left as written: ${r.missing.join(', ')}.` : ''}` }
}

export const canvasTools: ToolDef[] = [
  {
    name: 'html_render',
    description: 'Publish a self-contained HTML page (a chart, diagram, mockup or collage) as a sandboxed page shown above your reply. Check it first with html_preview. Pictures from your files (src="images/a.png") are embedded for you (10 MiB each, 25 MiB page); remote images and network requests are blocked, so embed data inline. The page follows the owner\'s light or dark theme. Returns its id; change it with canvas_edit.',
    properties: { title: S('Page title'), html: S('The full HTML document') },
    required: ['title', 'html'],
    auditRedact: ['html'],
    summary: (i) => `Render HTML page "${String(i.title ?? '').slice(0, 80)}"`,
    async run(i, c) {
      const load = (p: string) => {
        const f = fileFind(c, { path: p.replace(/^\.?\//, '') })
        const mime = f.kind === 'image' ? f.mediaType ?? mimeOf(f.name) : undefined
        taint(c, f.source)
        return mime && f.blobId ? { mime, bytes: readBlob(c.ctx.cfg.dataRoot, f.blobId) ?? Buffer.alloc(0) } : undefined
      }
      const html = str(i.html, 'html')
      const { cv, text } = publishHtml(c.ctx, { agentId: c.t.agent.id, title: str(i.title, 'title'), html, load, source: [...c.turn.sources][0] })
      card(c, cv)
      return text
    },
  },
  {
    name: 'canvas_create',
    description: 'Create a live React canvas beside the chat. Returns its id; change it with canvas_edit.',
    properties: { title: S('Canvas title'), tsx: S('One TSX module with a default-exported Canvas component') },
    required: ['title', 'tsx'],
    summary: (i) => `Create canvas "${i.title}"`,
    async present(_ctx, i) {
      return { title: `Create canvas ${String(i.title)}?`, fields: [changeField('', String(i.tsx ?? ''))] }
    },
    async run(i, c) {
      const tsx = str(i.tsx, 'tsx')
      bigTsx(tsx)
      compileCanvas(tsx)
      const now = Date.now()
      const source = [...c.turn.sources][0]
      const cv = writeVersion(c.ctx, { id: uid(), agentId: c.t.agent.id, title: str(i.title, 'title'), version: 0, html: tsx, format: 'tsx', createdAt: now, updatedAt: now, ...(source ? { source } : {}) }, 'agent')
      card(c, cv)
      return `Created canvas ${cv.id} (version 1). ${SELF_REVIEW}`
    },
  },
  {
    name: 'canvas_edit',
    description: `Edit a canvas, atomic, max ${MAX_OPS} ops: {"op":"str_replace","old","new"}, {"op":"set_title","title"}, {"op":"replace_all","tsx"}. Stale baseVersion: only unique str_replace.`,
    properties: {
      id: S('Canvas id'),
      baseVersion: { type: 'number' },
      ops: V.opsParam(),
    },
    required: ['id', 'baseVersion', 'ops'],
    summary: (i) => `Edit canvas ${i.id}`,
    async present(ctx, i, o) {
      const id = String(i.id)
      const cv = canvases(ctx).get(id)
      if (!cv || cv.agentId !== o.agent.id) return unavailable('canvas', id, 'no such canvas')
      if (Array.isArray(i.ops) && !i.ops.length) return unavailable('canvas', id, 'no ops: nothing to change')
      try {
        const out = V.edit(cv, i.baseVersion, norm(i.ops))
        check({ format: fmtOf(cv, i.ops) }, out.body)
        return { title: `Edit canvas ${cv.title}?`, fields: [...(out.title !== cv.title ? [{ label: 'New title', value: out.title }] : []), changeField(cv.html, out.body)] }
      } catch (e) { return unavailable('canvas', id, e instanceof Error ? e.message : 'invalid edit') }
    },
    async run(i, c) {
      const cv = find(c, i.id)
      if (Array.isArray(i.ops) && !i.ops.length) return `No ops given: canvas ${cv.id} is unchanged (version ${cv.version}). canvas_edit only changes a canvas; read its source with canvas_read {id}.`
      const out = V.edit(cv, i.baseVersion, norm(i.ops))
      const format = fmtOf(cv, i.ops)
      check({ format }, out.body)
      const source = [...c.turn.sources][0] ?? cv.source
      const next = writeVersion(c.ctx, { ...cv, html: out.body, title: out.title, ...(format ? { format } : {}), ...(source ? { source } : {}) }, 'agent')
      card(c, next)
      return `Edited canvas ${next.id} (version ${next.version})`
    },
  },
  {
    name: 'canvas_read',
    readOnly: true,
    description: 'Read the current version and source of a canvas. Optional from/to (1-based lines) or heading reads just that part.',
    properties: { id: S('Canvas id'), ...RANGE_PROPS },
    required: ['id'],
    summary: (i) => `Read canvas ${i.id}`,
    async run(i, c) {
      const cv = find(c, i.id)
      if (cv.source) (c.turn.tainted = true, c.turn.sources.add(cv.source))
      const r = readRange(plain(cv.html), i)
      return `version ${cv.version}${r.note ? ` (${r.note})` : ''}\n${r.body}`
    },
  },
  {
    name: 'canvas_style',
    readOnly: true,
    description: "Owner's dashboard style guide and checklist. Call before writing or redesigning a canvas.",
    properties: {},
    required: [],
    summary: () => 'Read dashboard style',
    async run(_i, c) { return canvasStyle(c.ctx) },
  },
  {
    name: 'canvas_delete',
    description: 'Delete (remove) a canvas by id. It goes to the Trash, where the owner can restore it for 30 days. Find ids with canvas_list.',
    properties: { id: S('Canvas id') },
    required: ['id'],
    summary: (i) => `Delete canvas ${i.id}`,
    async present(ctx, i, o) {
      const cv = canvases(ctx).get(String(i.id ?? ''))
      const mine = cv && cv.agentId === o.agent.id ? cv : undefined
      return { title: `Delete canvas ${mine ? mine.title : String(i.id ?? '')}?`, summary: 'It goes to the Trash for 30 days.', ...(mine ? { fields: [{ label: 'Version', value: `v${mine.version}` }] } : { warning: 'No canvas found with that id.' }) }
    },
    async run(i, c) {
      const cv = find(c, i.id)
      trashCanvas(c.ctx, cv.id)
      return `Deleted canvas ${JSON.stringify(dataTitle(cv.title))} (${cv.id}); it is in the Trash for 30 days, where the owner can restore it.`
    },
  },
  {
    name: 'canvas_export_pdf',
    description: 'Export one of your canvases to a PDF in your files (named after the canvas; every section expanded, light theme). Needs Chrome, Chromium, Edge or Brave on this computer.',
    properties: { id: S('Canvas id') },
    required: ['id'],
    summary: (i) => `Export canvas ${i.id} to PDF`,
    async present(ctx, i, o) {
      const cv = canvases(ctx).get(String(i.id ?? ''))
      return { title: `Export canvas ${cv && cv.agentId === o.agent.id ? cv.title : String(i.id ?? '')} to PDF?` }
    },
    async run(i, c) {
      const cv = find(c, i.id)
      taint(c, cv.source)
      const source = [...c.turn.sources][0] ?? cv.source
      const saved = await exportCanvasPdf(c.ctx, cv, { signal: c.signal, ...(source ? { source } : {}) })
      fileCard(c, saved)
      return `Exported canvas ${cv.id} to ${saved.path ?? saved.name} (file id ${saved.id}, version ${saved.version}${saved.pages ? `, ${saved.pages} pages` : ''}).`
    },
  },
  {
    name: 'canvas_list',
    readOnly: true,
    description: 'List your canvases: id, title, version, last update.',
    properties: {},
    required: [],
    summary: () => 'List canvases',
    async run(_i, c) {
      return canvases(c.ctx).list(c.t.agent.id).map((x) => `${x.id} · ${x.title} · v${x.version} · ${new Date(x.updatedAt).toISOString()}`).join('\n') || 'No canvases.'
    },
  },
]
