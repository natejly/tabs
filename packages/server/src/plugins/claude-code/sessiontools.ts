import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { deviceTools } from '../devicepanel/tools.js'
import { PRIOR_TOOL, priorTool, readPrior } from './priorsession.js'
import { callPage } from './sendmedia.js'
import { isSessionView, publishTab, SESSION_VIEWS, sessionTab } from '../showtab/open.js'
import { config, type Rec } from './store.js'

/**
 * More tools for a coding session's own agent, on the same loopback `boathouse` host as the orchestration tools (delegate.ts): list_projects, html_render, show_tab and the simulator's device_* tools
 * (the same ones a Bot has). Reads need no card; html_render only shows the owner a sandboxed page (send_to_owner's own limits); device_* writes go through the session's own mode like delegate_task.
 */
const S = (description: string) => ({ type: 'string', description })
const HTML_MAX = 1024 * 1024
export const DEVICE_WRITES = deviceTools.filter((t) => t.surface).map((t) => t.name)
export const EXTRA_NAMES: readonly string[] = ['list_projects', 'html_render', 'show_tab', PRIOR_TOOL, ...deviceTools.map((t) => t.name)]
export const EXTRA_READS: readonly string[] = ['list_projects', 'show_tab', PRIOR_TOOL, 'device_list', 'device_screenshot']

export const extraTools = (): McpTool[] => [
  { name: 'list_projects', description: "The owner's projects (repos) known to Tabs: id · name · path · base branch. Read-only.", inputSchema: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'html_render', description: 'Answer with a small live page (a chart, a mock-up, a diagram, a table that sorts), shown right in this session\'s transcript. One self-contained HTML document, up to 1 MB: inline CSS, scripts and data: images only. It runs sandboxed with no network (no CDNs, no fetch), no links out, no popups. It follows the owner\'s light or dark theme: use var(--bh-fg), var(--bh-bg), var(--bh-mute), var(--bh-line), var(--bh-accent) or prefers-color-scheme, and leave the page background unset. It grows to its content up to about 560px, then scrolls.', inputSchema: { type: 'object', required: ['html'], additionalProperties: false, properties: { html: S('The whole HTML document'), title: S('Short page title'), caption: S('One line for the owner') } } },
  { name: 'show_tab', description: "Open part of this session as a tab beside it, so the owner sees it: its diff, terminal, files, pull request, or one file you name. Use it when seeing the thing helps or the owner asks; for a website use the browser tool.", inputSchema: { type: 'object', required: ['what'], additionalProperties: false, properties: { what: { type: 'string', enum: Object.keys(SESSION_VIEWS).filter((v) => v !== 'session') }, path: S('With what=files: one file, relative to the session folder') } } },
  priorTool(),
  ...deviceTools.map((t) => ({ name: t.name, description: t.description, inputSchema: { type: 'object', additionalProperties: false, properties: t.properties, required: t.required } })),
]

export async function callExtra(ctx: Ctx, s: Rec, name: string, a: Record<string, unknown>): Promise<McpResult> {
  try {
    if (name === 'list_projects') {
      const rs = config(ctx).repos
      return text(rs.length ? rs.map((r) => `${r.id} · ${r.label} · ${r.path} · base ${r.base}`).join('\n') : 'No projects yet.')
    }
    if (name === PRIOR_TOOL) return text(readPrior(ctx, s, a))
    if (name === 'html_render') {
      if (typeof a.html !== 'string' || !a.html.trim()) throw new Error('"html" is required')
      if (Buffer.byteLength(a.html) > HTML_MAX) throw new Error('The page is over 1 MB.')
      return callPage(ctx, s.id, { html: a.html, title: a.title, caption: a.caption })
    }
    if (name === 'show_tab') {
      if (!isSessionView(a.what)) throw new Error('"what" is one of diff, terminal, files, pull_request')
      const o = sessionTab(s, a.what, typeof a.path === 'string' && a.path.trim() ? a.path.trim() : undefined)
      publishTab(ctx, { agentId: s.agentId, ...o })
      return text(`Opened "${o.title}" beside the session.`)
    }
    const d = deviceTools.find((t) => t.name === name)
    if (!d) throw new Error(`Unknown tool "${name}"`)
    const images: { mediaType: 'image/png'; dataBase64: string }[] = []
    const out = await d.run(a, { attach: (i: typeof images) => void images.push(...i) } as never)
    return { content: [{ type: 'text', text: out }, ...images.map((i) => ({ type: 'image' as const, data: i.dataBase64, mimeType: i.mediaType }))] } as McpResult
  } catch (e) { return errResult(errMsg(e)) }
}
const text = (t: string): McpResult => ({ content: [{ type: 'text', text: t }] })
