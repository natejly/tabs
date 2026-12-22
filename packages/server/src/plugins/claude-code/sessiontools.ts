import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { canvases, publishHtml } from '../canvas/tools.js'
import type { ImageLoader } from '../canvas/htmlrender.js'
import { deviceTools } from '../devicepanel/tools.js'
import { htmlPreviewTool } from '../genui/htmlpreview.js'
import { announceMedia } from './codenotify.js'
import { classify, ensureTemp, LIMITS, readCapped, resolveShare, sendEnabled, tempOf } from './sendmedia.js'
import { addEvent, config, events, type Rec } from './store.js'

/**
 * More tools for a coding session's own agent, on the same loopback `boathouse` host as the orchestration tools (delegate.ts): list_projects, html_render, html_preview and the simulator's device_* tools
 * (the same ones a Bot has). Reads need no card; html_render publishes a page through the Bot tool's own core (canvas/tools.ts publishHtml: same sandbox, limits and theme) and shows it inline
 * in the session's tab; device_* writes go through the session's own mode like delegate_task.
 */
const S = (description: string) => ({ type: 'string', description })
const IMG_MAX = 10 * 1_048_576 // what canvas/htmlrender.ts embeds at most: a bigger file is not read at all
export const DEVICE_WRITES = deviceTools.filter((t) => t.surface).map((t) => t.name)
export const EXTRA_NAMES: readonly string[] = ['list_projects', 'html_render', 'html_preview', ...deviceTools.map((t) => t.name)]
export const EXTRA_READS: readonly string[] = ['list_projects', 'html_preview', 'device_list', 'device_screenshot']

export const extraTools = (): McpTool[] => [
  { name: 'list_projects', description: "The owner's projects (repos) known to Tabs: id · name · path · base branch. Read-only.", inputSchema: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'html_render', description: 'Publish a self-contained HTML page (a report, chart, diagram or mock-up) as a sandboxed page shown inline in this session\'s chat. Check it first with html_preview. Pictures from your working folder (src="images/a.png") are embedded for you (10 MiB each, 25 MiB page); remote images and network requests are blocked, so embed data inline. The page follows the owner\'s light or dark theme. Returns its id; pass that id to publish a changed version.', inputSchema: { type: 'object', required: ['html'], additionalProperties: false, properties: { html: S('The full HTML document'), title: S('Page title'), caption: S('One line for the owner'), id: S('A page this session published: this call replaces it (a new version)') } } },
  { name: htmlPreviewTool.name, description: htmlPreviewTool.description, inputSchema: { type: 'object', additionalProperties: false, properties: htmlPreviewTool.properties, required: htmlPreviewTool.required } },
  ...deviceTools.map((t) => ({ name: t.name, description: t.description, inputSchema: { type: 'object', additionalProperties: false, properties: t.properties, required: t.required } })),
]

export async function callExtra(ctx: Ctx, s: Rec, name: string, a: Record<string, unknown>): Promise<McpResult> {
  try {
    if (name === 'list_projects') {
      const rs = config(ctx).repos
      return text(rs.length ? rs.map((r) => `${r.id} · ${r.label} · ${r.path} · base ${r.base}`).join('\n') : 'No projects yet.')
    }
    if (name === 'html_render') {
      if (typeof a.html !== 'string' || !a.html.trim()) throw new Error('"html" is required')
      if (!sendEnabled(ctx)) throw new Error('The owner turned off sending files in Settings -> Coding.')
      const title = (typeof a.title === 'string' && a.title.trim()) || 'Page'
      const base = typeof a.id === 'string' && a.id ? canvases(ctx).get(a.id) : undefined
      if (a.id !== undefined && (!base || base.agentId !== s.agentId || !events(ctx, s.id, 0, 1_000_000).some((e) => e.kind === 'page' && e.id === base.id))) throw new Error(`No page "${String(a.id).slice(0, 64)}" from this session. Leave "id" out to publish a new page.`)
      const { cv, text: said } = publishHtml(ctx, { agentId: s.agentId, title, html: a.html, load: imageOf(ctx, s), source: s.taintSources?.[0], base })
      const caption = typeof a.caption === 'string' ? a.caption.replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '').trim().slice(0, LIMITS.caption) : ''
      addEvent(ctx, s.id, { kind: 'page', id: cv.id, title: cv.title, version: cv.version, ...(caption ? { caption } : {}) })
      announceMedia(ctx, s, 'a page')
      return text(`${said}${saveCopy(s, title, a.html)}`)
    }
    const d = name === htmlPreviewTool.name ? htmlPreviewTool : deviceTools.find((t) => t.name === name)
    if (!d) throw new Error(`Unknown tool "${name}"`)
    const images: { mediaType: 'image/png'; dataBase64: string }[] = []
    const out = await d.run(a, { attach: (i: typeof images) => void images.push(...i) } as never)
    return { content: [{ type: 'text', text: out }, ...images.map((i) => ({ type: 'image' as const, data: i.dataBase64, mimeType: i.mediaType }))] } as McpResult
  } catch (e) { return errResult(errMsg(e)) }
}
const text = (t: string): McpResult => ({ content: [{ type: 'text', text: t }] })

/** A picture the page names, by the rules of send_to_owner (sendmedia.ts): a real image inside the session's folder or its temp folder, never a secret. Anything else stays as written. */
const imageOf = (ctx: Ctx, s: Rec): ImageLoader => (p) => {
  if (s.remote) return undefined // its folder is on another computer
  const rp = resolveShare(p, [s.cwd, tempOf(s.id)].filter((r) => fs.existsSync(r)), ctx.cfg.dataRoot)
  if (fs.statSync(rp).size > IMG_MAX) return undefined
  const bytes = readCapped(ctx, rp)
  const c = classify(bytes, path.extname(rp).slice(1).toLowerCase())
  return c.kind === 'image' ? { mime: c.mime, bytes } : undefined
}
/** The page as written, as a file in the session's temp folder (what html_render used to make): the agent can still open it or send it. Best effort. */
function saveCopy(s: Rec, title: string, html: string): string {
  if (s.remote) return ''
  try {
    ensureTemp(s.id)
    const file = path.join(tempOf(s.id), `${title.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 60) || 'page'}.html`)
    fs.writeFileSync(file, html, { mode: 0o600 })
    return ` Saved as ${file}.`
  } catch { return '' }
}
