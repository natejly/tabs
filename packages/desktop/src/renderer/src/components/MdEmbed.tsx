import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { SiteIcon, noteVisit } from './LinkIcon'
import { api } from '../api'
import { useApp } from '../context'
import { CANVAS_CSP, canvasUrl, fileUrl, HEIGHT_SCRIPT } from '../lib/canvasUrl'
import { parseCanvasMsg, useCanvasHost } from '../lib/canvasState'
import { imgSize, isEmbedSrc, remoteImg, resolveEmbed, type EmbedRef } from '../lib/embeds'
import { isHtmlName } from '../lib/uploads'
import { Icon } from './icons'
import { ResizableEmbed } from './ResizableEmbed'
import { Button } from '../ui'

/** Opt-in for `Markdown`: html canvases render inline. `html` set = static export (embed html by name, fixed-height frames). */
export type Embeds = { agentId?: string; ownerKind?: 'crew'; html?: Record<string, string> }
export const EmbedCtx = createContext<Embeds | null>(null)

const cache = new Map<string, { at: number; p: Promise<EmbedRef[]> }>()
/** html files and canvases a doc can embed, by tier: the owner's library, shared crew files (`@crew/…`), then every other library. */
export function embedIndex(agentId: string, ownerKind?: 'crew'): Promise<EmbedRef[]> {
  const k = `${agentId}:${ownerKind ?? ''}`
  const hit = cache.get(k)
  if (hit && Date.now() - hit.at < 15_000) return hit.p
  const fileRef = (f: { id: string; name: string; path?: string; version: number; agentId: string }, tier: number, pre = ''): EmbedRef => ({ id: f.id, type: 'file', name: f.name, path: pre ? pre + (f.path ?? f.name) : f.path, version: f.version, tier, agentId: f.agentId })
  const crewRefs = (crewId: string) => api.fileTree(crewId, 'crew').then((t) => t.files.filter((f) => isHtmlName(f.name)).map((f) => fileRef(f, 1, '@crew/'))).catch((): EmbedRef[] => [])
  const p = Promise.all([
    api.fileTree(agentId, ownerKind).then((t) => t.files.filter((f) => isHtmlName(f.name)).map((f) => fileRef(f, 0))),
    api.canvases(agentId).then((cs) => cs.map((c): EmbedRef => ({ id: c.id, type: 'canvas', name: c.title, version: c.version, tier: 0 }))).catch((): EmbedRef[] => []),
    (ownerKind === 'crew' ? Promise.resolve([agentId]) : api.crews().then((s) => s.crews.filter((c) => c.memberIds.includes(agentId)).map((c) => c.id)).catch((): string[] => [])).then((ids) => Promise.all(ids.map(crewRefs))).then((l) => l.flat()),
    api.files().then((fs) => fs.filter((f) => isHtmlName(f.name)).map((f) => fileRef(f, 2))).catch((): EmbedRef[] => []),
    api.canvases().then((cs) => cs.map((c): EmbedRef => ({ id: c.id, type: 'canvas', name: c.title, version: c.version, tier: 2, agentId: c.agentId }))).catch((): EmbedRef[] => []),
  ]).then((l) => { const all = l.flat(), known = new Set(all.filter((r) => r.tier !== 2).map((r) => r.id)); return all.filter((r) => r.tier !== 2 || !known.has(r.id)) })
  p.catch(() => cache.delete(k))
  cache.set(k, { at: Date.now(), p })
  return p
}

/** srcdoc for html that did not come through the canvas scheme: same CSP, doctype first so the page keeps standards mode. */
export const srcDocOf = (html: string, withHeight = true): string => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${CANVAS_CSP}">${html}${withHeight ? HEIGHT_SCRIPT : ''}`

type Src = { src: string } | { srcDoc: string }
function EmbedFrame({ title, frame, item, agentId }: { title: string; frame: Src; item?: EmbedRef; agentId?: string }) {
  const { openBeside } = useApp()
  const el = useRef<HTMLIFrameElement>(null)
  const [h, setH] = useState(320)
  const canvasId = item?.type === 'canvas' ? item.id : ''
  useCanvasHost(el, canvasId, !!canvasId)
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== el.current?.contentWindow) return
      const m = parseCanvasMsg(e.data)
      if (m?.t === 'canvas-height') setH(Math.min(600, Math.max(80, m.h)))
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [])
  return (
    <span className="md-embed">
      <ResizableEmbed id={item?.id} autoHeight={h}>
        <iframe ref={el} title={title} sandbox={'src' in frame ? 'allow-scripts allow-downloads' : 'allow-scripts'} {...frame} />
      </ResizableEmbed>
      {item && <Button type="button" onClick={(e) => { e.stopPropagation(); openBeside({ type: item.type, id: item.id, title: item.name, version: item.version }, item.agentId ?? agentId) }} variant="ghost" size="sm" className="md-embed-open">Open</Button>}
    </span>
  )
}

const staticFrame = (title: string, html: string) => <span className="md-embed"><iframe title={title} sandbox="allow-scripts" style={{ height: 480 }} srcDoc={srcDocOf(html, false)} /></span>

/** ```html preview: the block's own html in a sandboxed frame. */
export function HtmlPreview({ code }: { code: string }) {
  const ctx = useContext(EmbedCtx)
  return ctx?.html ? staticFrame('HTML preview', code) : <EmbedFrame title="HTML preview" frame={{ srcDoc: srcDocOf(code) }} />
}

function Embed({ name }: { name: string }) {
  const ctx = useContext(EmbedCtx)!
  const [ref, setRef] = useState<EmbedRef | null | undefined>(undefined)
  useEffect(() => {
    if (ctx.html || !ctx.agentId) return setRef(null)
    let dead = false
    void embedIndex(ctx.agentId, ctx.ownerKind).then((i) => { if (!dead) setRef(resolveEmbed(name, i)) }, () => { if (!dead) setRef(null) })
    return () => { dead = true }
  }, [name, ctx.agentId, ctx.ownerKind, ctx.html])
  if (ctx.html) return ctx.html[name] !== undefined ? staticFrame(name, ctx.html[name]) : <span className="hint">Not found: {name}</span>
  if (ref === undefined) return <span className="hint">{name}…</span>
  if (!ref) return <span className="hint">Not found: {name}</span>
  return <EmbedFrame title={name} item={ref} agentId={ctx.agentId} frame={{ src: ref.type === 'canvas' ? canvasUrl(ref.id, ref.version) : fileUrl(ref.id, ref.version) }} />
}

const decode = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
/** Live preview supplies this: an image dragged to a new width (px) is written back to the markdown. */
export const ImgResizeCtx = createContext<((img: HTMLImageElement, w: number) => void) | null>(null)
/** `img`: Obsidian sizing (`![alt|300](x.png)`); with embeds, an image whose src is a library .html file becomes a live frame. */
export function MdImg({ src, alt, title, width, height }: { src?: string; alt?: string; title?: string; width?: string | number; height?: string | number }) {
  const ctx = useContext(EmbedCtx)
  const rz = useContext(ImgResizeCtx)
  const name = src ? decode(src) : ''
  if (ctx && name && isEmbedSrc(name)) return <Embed name={name} />
  const { alt: a, w, h } = imgSize(alt)
  const remote = ctx?.html ? null : remoteImg(src) // a static export keeps <img>: markdownToHtml inlines each one as a data uri
  if (remote) return <a className="md-img-chip" href={remote.href} title={remote.href} onClick={(e) => { e.preventDefault(); noteVisit(remote.href); void window.desktop.openExternal(remote.href).catch(() => {}) }}><SiteIcon href={remote.href} fallback={<Icon name="image" size={13} />} /><span>{a.trim() || remote.hostname}</span></a>
  const img = <img src={src} alt={a} title={title} width={w ? undefined : width} height={w ? undefined : height} style={w ? { width: w, height: h ?? 'auto', maxWidth: '100%' } : undefined} />
  return !rz ? img : (
    <span className="md-img">
      {img}
      <span className="md-img-grip" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => {
        e.preventDefault(); e.stopPropagation()
        const el = e.currentTarget, im = el.previousElementSibling as HTMLImageElement, x = e.clientX, w0 = im.offsetWidth
        el.setPointerCapture(e.pointerId)
        el.onpointermove = (m) => { im.style.width = `${Math.max(24, w0 + m.clientX - x)}px`; im.style.height = 'auto' }
        el.onpointerup = () => { el.onpointermove = el.onpointerup = null; rz(im, Math.round(im.offsetWidth)) }
      }} />
    </span>
  )
}
