import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { api } from '../api'
import { Markdown, loadHighlight } from '../components/Markdown'
import { embedIndex } from '../components/MdEmbed'
import { botImageBlob } from '../components/MdEmbed'
import { embedNames, exportImagePaths, imgRefs, resolveEmbed, rewriteImgRefs } from './embeds'
import { exportStem, inlineCssUrls, isAppUrl, standaloneHtml, type ExportFormat } from './exportDoc'
import { containsMath } from './md'

const toDataUri = (b: Blob) => new Promise<string>((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result as string); f.onerror = () => rej(f.error); f.readAsDataURL(b) })
const fetchDataUri = async (url: string): Promise<string | null> => { try { const r = await fetch(url); return r.ok ? await toDataUri(await r.blob()) : null } catch { return null } }
/** All page css, each sheet's relative url() resolved against its own base and inlined (KaTeX fonts, backgrounds). */
const pageCss = async () => (await Promise.all([...document.styleSheets].map(async (s) => {
  let css = ''
  try { css = [...s.cssRules].map((r) => r.cssText).join('\n') } catch { return '' }
  return inlineCssUrls(css, s.href ?? document.baseURI, fetchDataUri)
}))).join('\n')

/** Html of each embed the doc names, by name; tsx canvases become a page with the kit runtime inlined (none if the kit is not built). */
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
      else {
        const c = await api.canvas(r.id)
        if (c.format !== 'tsx') out[n] = c.html
        else { const v = await api.canvasVersion(r.id, c.version); const pg = v.js ? await window.desktop.canvasPage(v.js) : null; if (pg) out[n] = pg }
      }
    } catch { /* left as "Not found" */ }
  }))
  return out
}

/** Each relative image the doc shows, by its src as written: the bytes of the file it resolves to (missing ones are left out). */
async function botImages(text: string, dir?: string, agentId?: string, ownerKind?: 'crew'): Promise<{ ref: string; blob: Blob }[]> {
  if (!agentId) return []
  const got = await Promise.all(imgRefs(text).map(async (ref) => {
    try { const blob = await botImageBlob(agentId, ownerKind, ref, dir); return blob ? { ref, blob } : null } catch { return null }
  }))
  return got.filter((g): g is { ref: string; blob: Blob } => !!g)
}

/** The doc rendered by the app's own Markdown into a standalone page (offscreen, so math and diagrams have time to load). */
export async function markdownToHtml(title: string, text: string, agentId?: string, ownerKind?: 'crew', dir?: string): Promise<string> {
  const html = await embedHtml(text, agentId, ownerKind)
  const images = Object.fromEntries(await Promise.all((await botImages(text, dir, agentId, ownerKind)).map(async (i) => [i.ref, await toDataUri(i.blob)] as const)))
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:780px'
  host.dataset.theme = 'light' // exports are always dark ink on white: what is drawn at render time (diagrams) must read the light tokens, even in a dark app
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    // the render below is synchronous and the export snapshots soon after, so have the grammars loaded first or fences export plain
    if (/^\s*(```|~~~)/m.test(text)) await loadHighlight().catch(() => {})
    flushSync(() => root.render(<div className="viewer-doc"><Markdown text={text} embeds={{ agentId, ownerKind, html, dir, images }} /></div>))
    await new Promise((r) => setTimeout(r, containsMath(text) || /```mermaid/.test(text) ? 1500 : 50))
    await Promise.race([Promise.all([document.fonts.ready, ...[...host.querySelectorAll('img')].map((i) => i.decode().catch(() => {}))]), new Promise((r) => setTimeout(r, 5000))])
    await Promise.all([...host.querySelectorAll('img')].map(async (img) => {
      if (!img.src || img.src.startsWith('data:')) return
      const d = await fetchDataUri(img.src)
      if (d) img.src = d
      else if (isAppUrl(img.src)) { const s = document.createElement('span'); s.className = 'hint'; s.textContent = img.alt; img.replaceWith(s) }
    }))
    host.querySelectorAll('.codeblock-head button, .md-table-actions, .md-embed-open').forEach((e) => e.remove())
    return standaloneHtml(title, host.innerHTML, await pageCss())
  } finally { root.unmount(); host.remove() }
}

/** Native save dialog for a markdown doc; false = cancelled. */
export async function exportMarkdown(f: { name: string; text: string; dir?: string; agentId?: string; ownerKind?: 'crew' }, format: ExportFormat): Promise<boolean> {
  const stem = exportStem(f.name)
  if (format !== 'md') return window.desktop.exportDoc(stem, format, await markdownToHtml(stem, f.text, f.agentId, f.ownerKind, f.dir))
  // images go beside the text at their relative paths; one that would land outside the folder (`../x.png`, `/x.png`) goes under assets/ and the text is rewritten to match
  const imgs = await botImages(f.text, f.dir, f.agentId, f.ownerKind)
  const to = exportImagePaths(imgs.map((i) => i.ref))
  const assets = await Promise.all(imgs.map(async (i) => ({ path: to.get(i.ref)!, data: await i.blob.arrayBuffer() })))
  return window.desktop.exportDoc(stem, 'md', rewriteImgRefs(f.text, new Map([...to].filter(([r, p]) => r !== p))), assets)
}
