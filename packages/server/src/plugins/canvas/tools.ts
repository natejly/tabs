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
import { changeField, unavailable } from '../files/change.js'
import { MAX_OPS, versioned, type Op } from '../versioned.js'

export const MAX_HTML = 1_048_576
const V = versioned<Canvas>({ noun: 'canvas', items: 'canvases', vers: 'canvas_versions', body: 'html', title: 'title', titleOp: 'set_title', idKey: 'canvasId', maxBody: MAX_HTML, readTool: 'canvas_read', extra: ['format'], versionOut: (v) => (v.format === 'tsx' ? { format: 'tsx', js: compiledFor(v.canvasId as string, v.version as number, v.html as string) } : { format: 'html' }), onRemove: (ctx, id) => { ctx.store('canvas_state').del(id) } })
export const canvases = V.items, versions = V.versions, deleteCanvas = V.remove, restoreVersion = V.restore, writeVersion = V.write, canvasRoutes = V.routes
export type CanvasOp = { op: 'str_replace'; old: string; new: string } | { op: 'set_title'; title: string } | { op: 'replace_all'; html?: string; tsx?: string }
/** replace_all takes {tsx} (or legacy {html}); the body lives in `html` either way. */
const norm = (ops: unknown): Op[] => (Array.isArray(ops) ? ops.map((o) => (o?.op === 'replace_all' && o.tsx !== undefined ? { op: 'replace_all', html: o.tsx } : o)) : (ops as Op[]))
export const applyOps = (html: string, title: string, ops: CanvasOp[]) => { const r = V.applyOps(html, title, norm(ops)); return { html: r.body, title: r.title } }
/** A replace_all {tsx} turns a legacy html canvas into a tsx one. */
const fmtOf = (cv: Pick<Canvas, 'format'>, ops: unknown) => (Array.isArray(ops) && ops.some((o) => o?.op === 'replace_all' && o.tsx !== undefined) ? 'tsx' as const : cv.format)
/** Compile-check a tsx body before it is written: the error (with line:col) goes back to the agent. */
const check = (cv: Pick<Canvas, 'format'>, body: string) => { if (cv.format === 'tsx') compileCanvas(body) }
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

export const CANVAS_GUIDE = `Canvases: live React pages the owner opens beside the chat (canvas_create, canvas_edit).
- Write one self-contained TSX module: \`export default function Canvas()\`. Import only from "react" and "boathouse/canvas"; no other imports, no network.
- Kit: <Section id title defaultOpen?>, <Checkbox id label>, <Checklist id items={string[]}>, <Table columns={string[]} rows={(string|number)[][]}>, <BarChart data={{label,value}[]}>, <LineChart data | series={{name,data}[]}>, <Math tex block?>, useCanvasState(key, initial).
- Embed data inline. Give stateful kit components a stable \`id\`; useCanvasState(key, initial) persists across reloads and edits.
- Compile errors come back as the tool error with line:col; fix and retry. Change a canvas with canvas_edit str_replace, not by recreating it.
- Before writing or substantially redesigning a canvas (dashboard, report, page), call canvas_style and follow it; self-review against its checklist before saying it is done.
- Use canvases for anything interactive or visual; use write_document for prose.
- Dashboards are canvases: when the owner asks for a dashboard, tracker, live view, or "make me a page", always build a canvas (not a markdown file) with real data, charts and controls. Keep it updated when they ask for changes.`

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
    description: 'Create a live React canvas the owner can open beside the chat. Returns its id; change it later with canvas_edit.',
    properties: { title: S('Canvas title'), tsx: S('One TSX module with a default-exported Canvas component') },
    required: ['title', 'tsx'],
    summary: (i) => `Create canvas "${i.title}"`,
    async present(_ctx, i) {
      return { title: `Create canvas ${String(i.title)}?`, fields: [changeField('', String(i.tsx ?? ''))] }
    },
    async run(i, c) {
      const tsx = str(i.tsx, 'tsx')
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
    description: `Edit a canvas in place with up to ${MAX_OPS} ops, applied all-or-nothing: str_replace {old,new} (old must match exactly once), set_title {title}, replace_all {tsx}. baseVersion is the version you last saw; if it is stale, unique str_replace ops still apply.`,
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
        const out = V.edit(cv, i.baseVersion, norm(i.ops))
        check({ format: fmtOf(cv, i.ops) }, out.body)
        return { title: `Edit canvas ${cv.title}?`, fields: [...(out.title !== cv.title ? [{ label: 'New title', value: out.title }] : []), changeField(cv.html, out.body)] }
      } catch (e) { return unavailable('canvas', id, e instanceof Error ? e.message : 'invalid edit') }
    },
    async run(i, c) {
      const cv = find(c, i.id)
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
    description: 'Read the current version and source of a canvas. Optional from/to (1-based inclusive lines) or heading read just that part.',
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
    name: 'canvas_style',
    description: "The owner's dashboard style guide and review checklist. Call before writing or substantially redesigning a canvas.",
    properties: {},
    required: [],
    summary: () => 'Read dashboard style',
    async run(_i, c) { return canvasStyle(c.ctx) },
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
