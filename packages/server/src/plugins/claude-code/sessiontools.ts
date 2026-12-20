import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { deviceTools } from '../devicepanel/tools.js'
import { callMedia, ensureTemp, tempOf } from './sendmedia.js'
import { config, type Rec } from './store.js'

/**
 * More tools for a coding session's own agent, on the same loopback `boathouse` host as the orchestration tools (delegate.ts): list_projects, html_render and the simulator's device_* tools
 * (the same ones a Bot has). Reads need no card; html_render only shows the owner a page (send_to_owner's own limits); device_* writes go through the session's own mode like delegate_task.
 */
const S = (description: string) => ({ type: 'string', description })
const HTML_MAX = 1024 * 1024
export const DEVICE_WRITES = deviceTools.filter((t) => t.surface).map((t) => t.name)
export const EXTRA_NAMES: readonly string[] = ['list_projects', 'html_render', ...deviceTools.map((t) => t.name)]
export const EXTRA_READS: readonly string[] = ['list_projects', 'device_list', 'device_screenshot']

export const extraTools = (): McpTool[] => [
  { name: 'list_projects', description: "The owner's projects (repos) known to Tabs: id · name · path · base branch. Read-only.", inputSchema: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'html_render', description: 'Show the owner an HTML page you wrote (a report, a mock-up, a chart) in this session\'s tab. One self-contained document, up to 1 MB; it is shown as a file the owner opens, never run by Tabs.', inputSchema: { type: 'object', required: ['html'], additionalProperties: false, properties: { html: S('The whole HTML document'), title: S('File name without extension'), caption: S('One line for the owner') } } },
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
      if (Buffer.byteLength(a.html) > HTML_MAX) throw new Error('The page is over 1 MB.')
      ensureTemp(s.id)
      const base = (typeof a.title === 'string' ? a.title : 'page').replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 60) || 'page'
      const file = path.join(tempOf(s.id), `${base}.html`)
      fs.writeFileSync(file, a.html, { mode: 0o600 })
      return callMedia(ctx, s.id, { files: [file], caption: a.caption })
    }
    const d = deviceTools.find((t) => t.name === name)
    if (!d) throw new Error(`Unknown tool "${name}"`)
    const images: { mediaType: 'image/png'; dataBase64: string }[] = []
    const out = await d.run(a, { attach: (i: typeof images) => void images.push(...i) } as never)
    return { content: [{ type: 'text', text: out }, ...images.map((i) => ({ type: 'image' as const, data: i.dataBase64, mimeType: i.mediaType }))] } as McpResult
  } catch (e) { return errResult(errMsg(e)) }
}
const text = (t: string): McpResult => ({ content: [{ type: 'text', text: t }] })
