import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { api } from '../api'
import { Markdown } from '../components/Markdown'
import { embedIndex } from '../components/MdEmbed'
import { embedNames, resolveEmbed } from './embeds'
import { exportStem, standaloneHtml, type ExportFormat } from './exportDoc'
import { containsMath } from './md'

const pageCss = () => [...document.styleSheets].map((s) => { try { return [...s.cssRules].map((r) => r.cssText).join('\n') } catch { return '' } }).join('\n')
// Exports are always light, whatever the app theme (mermaid still draws in the live theme).
const htmlAttrs = () => [...document.documentElement.attributes].filter((a) => a.name !== 'data-theme').map((a) => `${a.name}="${a.value.replace(/"/g, '&quot;')}"`).concat('data-theme="light"').join(' ')

/** Html of each embed the doc names, by name; canvases written in tsx need the app's runtime, so they stay out. */
async function embedHtml(text: string, agentId?: string, ownerKind?: 'crew'): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const names = embedNames(text)
  if (!names.length || !agentId) return out
  const idx = await embedIndex(agentId, ownerKind).catch(() => [])
  await Promise.all(names.map(async (n) => {
    const r = resolveEmbed(n, idx)
    if (!r) return
    try {
      if (r.type === 'file') out[n] = (await api.file(r.id)).text
      else { const c = await api.canvas(r.id); if (c.format !== 'tsx') out[n] = c.html }
    } catch { /* left as "Not found" */ }
  }))
  return out
}

/** The doc rendered by the app's own Markdown into a standalone page (offscreen, so math and diagrams have time to load). */
export async function markdownToHtml(title: string, text: string, agentId?: string, ownerKind?: 'crew'): Promise<string> {
  const html = await embedHtml(text, agentId, ownerKind)
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:780px'
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<div className="viewer-doc"><Markdown text={text} embeds={{ agentId, ownerKind, html }} /></div>))
    await new Promise((r) => setTimeout(r, containsMath(text) || /```mermaid/.test(text) ? 1500 : 50))
    host.querySelectorAll('.codeblock-head button, .md-table-actions, .md-embed-open').forEach((e) => e.remove())
    return standaloneHtml(title, host.innerHTML, pageCss(), htmlAttrs())
  } finally { root.unmount(); host.remove() }
}

/** Native save dialog for a markdown doc; false = cancelled. */
export async function exportMarkdown(f: { name: string; text: string; agentId?: string; ownerKind?: 'crew' }, format: ExportFormat): Promise<boolean> {
  const stem = exportStem(f.name)
  return window.desktop.exportDoc(stem, format, format === 'md' ? f.text : await markdownToHtml(stem, f.text, f.agentId, f.ownerKind))
}
