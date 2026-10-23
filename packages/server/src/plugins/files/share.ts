import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { createFile, freePath } from './tools.js'
import { filesDir } from './paths.js'

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** A single file: no scripts, no remote assets. Headings, lists, and paragraphs only. */
export function pageHtml(title: string, md: string): string {
  const blocks = md.trim().split(/\n{2,}/).map((block) => {
    const t = block.trim()
    if (!t) return ''
    const h = /^(#{1,3}) (.+)$/.exec(t)
    if (h) return `<h${h[1]!.length}>${esc(h[2]!)}</h${h[1]!.length}>`
    if (t.startsWith('```')) return `<pre>${esc(t.replace(/^```[^\n]*\n?|```$/g, ''))}</pre>`
    const lines = t.split('\n')
    if (lines.every((l) => /^[-*] /.test(l))) return `<ul>${lines.map((l) => `<li>${esc(l.slice(2))}</li>`).join('')}</ul>`
    return `<p>${esc(t).replace(/\n/g, '<br>')}</p>`
  }).join('\n')
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#222}pre{white-space:pre-wrap;background:#f4f4f4;padding:1rem}</style><h1>${esc(title)}</h1>\n${blocks}\n`
}

/** The owner asked for a report or a plan, not a question that merely mentions one. */
export const wantsReport = (text: string): boolean =>
  /\b(write|draft|make|prepare|turn|share|export)\b[\s\S]{0,80}\b(report|plan|write-?up|brief|proposal)\b/i.test(text)

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'page'

export function sharePage(ctx: Ctx, agentId: string, title: string, text: string, sessionId: string): { id: string; path: string; abs: string } {
  const rel = freePath(ctx, agentId, `shares/${slug(title)}.html`)
  const f = createFile(ctx, agentId, rel, pageHtml(title, text), 'agent')
  ctx.tx.add(agentId, sessionId, { kind: 'artifact', type: 'file', id: f.id, title: f.name, version: f.version })
  const abs = path.join(filesDir(ctx.cfg.dataRoot, { id: agentId, shared: false }), f.path ?? rel)
  return { id: f.id, path: f.path ?? rel, abs }
}

export const shareTool: ToolDef = {
  name: 'share_page',
  description: 'Turn a report or plan into a standalone HTML page in this Bot\'s files. Returns the file path (the owner can open it in Files and copy the path). Offer this when your answer is a report or a plan.',
  properties: { title: S('Page title'), text: S('The report or plan in markdown') },
  required: ['title', 'text'],
  summary: (i) => `Share page "${i.title}"`,
  async run(i, c: ToolCtx) {
    const title = str(i.title, 'title').slice(0, 120)
    const made = sharePage(c.ctx, c.t.agent.id, title, str(i.text, 'text'), c.t.tSessionId)
    c.ctx.inbox.publish({ id: `file:${made.id}`, pluginId: 'files', agentId: c.t.agent.id, kind: 'file', title, summary: 'Shareable page', actionable: false, href: `chat/${c.t.tAgentId}` })
    return `Shareable page ${made.path} (${made.id}). Open it in Files. Path: ${made.abs}`
  },
}
