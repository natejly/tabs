import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { backgroundClick } from '../lib/openClick'
import { SiteIcon, noteVisit } from './LinkIcon'
import { api } from '../api'
import { useApp } from '../context'
import { CANVAS_CSP, canvasUrl, fileUrl, HEIGHT_SCRIPT } from '../lib/canvasUrl'
import { parseCanvasMsg, useCanvasHost } from '../lib/canvasState'
import { imageMime, imgCandidates, imgSize, isEmbedSrc, isImageName, remoteImg, resolveEmbed, type EmbedRef } from '../lib/embeds'
import { isHtmlName } from '../lib/uploads'
import { Icon } from './icons'
import { ResizableEmbed } from './ResizableEmbed'
import { Button } from '../ui'
import { emit } from '../lib/bus'
import { ImageViewer } from './ImageViewer'
import { t } from '../../../shared/i18n'

const MEDIA = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac' } as const
const mediaMime = (name: string): string | undefined => MEDIA[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() as keyof typeof MEDIA]

/** An inline video or audio clip. A clip that fails to load says so and offers Retry (a fresh element, so the browser asks again). */
function MediaPlayer({ src, mime, name }: { src: string; mime: string; name: string }) {
  const [bad, setBad] = useState(false)
  const [n, setN] = useState(0)
  return (
    <span className="md-media">
      {mime.startsWith('video') ? <video key={n} src={src} controls preload="metadata" aria-label={name} onError={() => setBad(true)} /> : <audio key={n} src={src} controls preload="metadata" aria-label={name} onError={() => setBad(true)} />}
      {bad && <span className="error-text" role="alert">{t('Could not play {name}', { name })} <Button type="button" variant="ghost" size="sm" onClick={() => { setBad(false); setN((v) => v + 1) }}>{t('Retry')}</Button></span>}
    </span>
  )
}

/** Opt-in for `Markdown`: html canvases render inline. `html` set = static export (embed html by name, fixed-height frames). */
export type Embeds = { agentId?: string; ownerKind?: 'crew'; html?: Record<string, string>; /** The doc's own folder in the Bot's files: relative images resolve against it. */ dir?: string; /** Static export: each image src as written (decoded) to its data uri, resolved up front. */ images?: Record<string, string> }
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

const imgIndexCache = new Map<string, { at: number; p: Promise<Map<string, { id: string; version: number; name: string }>> }>()
/** The owner's image files by lower-case path. */
function imageIndex(agentId: string, ownerKind?: 'crew') {
  const k = `${agentId}:${ownerKind ?? ''}`
  const hit = imgIndexCache.get(k)
  if (hit && Date.now() - hit.at < 15_000) return hit.p
  const p = api.fileTree(agentId, ownerKind).then((t) => new Map(t.files.filter((f) => f.kind === 'image' || isImageName(f.name) || mediaMime(f.name)).map((f) => [(f.path ?? f.name).toLowerCase(), { id: f.id, version: f.version, name: f.name }] as const)))
  p.catch(() => imgIndexCache.delete(k))
  imgIndexCache.set(k, { at: Date.now(), p })
  return p
}
const imgBlobs = new Map<string, Promise<Blob>>()
const blobUrls = new WeakMap<Blob, string>()
/** Bytes of a Bot's image file for the first `src` candidate that exists, typed by extension (an untyped svg does not render); null = no such image. Exports read this: the renderer CSP blocks fetch() of a blob url. */
export async function botImageBlob(agentId: string, ownerKind: 'crew' | undefined, src: string, dir = ''): Promise<Blob | null> {
  const idx = await imageIndex(agentId, ownerKind)
  for (const c of imgCandidates(src, dir)) {
    const f = idx.get(c.toLowerCase())
    if (!f) continue
    const k = `${f.id}:${f.version}`
    if (!imgBlobs.has(k)) { const p = api.bytes(`/api/files/${f.id}/blob`).then((b) => new Blob([b], { type: mediaMime(f.name) ?? imageMime(f.name) })); p.catch(() => imgBlobs.delete(k)); imgBlobs.set(k, p) }
    return imgBlobs.get(k)!
  }
  return null
}
/** Blob url of the same image; null = no such image. */
export async function botImageUrl(agentId: string, ownerKind: 'crew' | undefined, src: string, dir = ''): Promise<string | null> {
  const b = await botImageBlob(agentId, ownerKind, src, dir)
  if (!b) return null
  if (!blobUrls.has(b)) blobUrls.set(b, URL.createObjectURL(b))
  return blobUrls.get(b)!
}

/** srcdoc for html that did not come through the canvas scheme: same CSP, doctype first so the page keeps standards mode. */
export const srcDocOf = (html: string, withHeight = true): string => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${CANVAS_CSP}">${html}${withHeight ? HEIGHT_SCRIPT : ''}`

type Src = { src: string } | { srcDoc: string }
function EmbedFrame({ title, frame, item, agentId }: { title: string; frame: Src; item?: EmbedRef; agentId?: string }) {
  const { openTab } = useApp()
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
      {item && <Button type="button" onClick={(e) => { e.stopPropagation(); openTab({ type: item.type, id: item.id, title: item.name, version: item.version }, item.agentId ?? agentId, backgroundClick(e) ? { focus: false } : undefined) }} variant="ghost" size="sm" className="md-embed-open">{t('Open')}</Button>}
    </span>
  )
}

const staticFrame = (title: string, html: string) => <span className="md-embed"><iframe title={title} sandbox="allow-scripts" style={{ height: 480 }} srcDoc={srcDocOf(html, false)} /></span>

/** ```html preview: the block's own html in a sandboxed frame. */
export function HtmlPreview({ code }: { code: string }) {
  const ctx = useContext(EmbedCtx)
  // The block runs from main's canvas scheme (a srcdoc frame inherits the app's script policy, so no script in it ever ran): sandboxed without same-origin, no network. While it registers (or when it
  // cannot: no desktop shell, over 10 MB) the frame shows the block as plain markup with scripts off.
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    setSrc(null)
    const reg = typeof window !== 'undefined' ? window.desktop?.canvasSnippet : undefined
    if (ctx?.html || !reg) return
    let dead = false
    const timer = setTimeout(() => { void reg(code).then((u) => { if (!dead && typeof u === 'string') setSrc(u) }, () => {}) }, 250) // a block still streaming in is not registered on every token
    return () => { dead = true; clearTimeout(timer) }
  }, [code, !!ctx?.html]) // eslint-disable-line react-hooks/exhaustive-deps
  return ctx?.html ? staticFrame('HTML preview', code) : <EmbedFrame title={t('HTML preview')} frame={src ? { src } : { srcDoc: srcDocOf(code) }} />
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
  if (ctx.html) return ctx.html[name] !== undefined ? staticFrame(name, ctx.html[name]) : <span className="hint">{t('Not found: {name}', { name })}</span>
  if (ref === undefined) return <span className="hint">{name}…</span>
  if (!ref) return <span className="hint">{t('Not found: {name}', { name })}</span>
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
  const own = ctx && src && !isEmbedSrc(name) ? imgCandidates(src, ctx.dir) : []
  const staged = src ? ctx?.images?.[name] : undefined
  const [bot, setBot] = useState<string | null | undefined>(undefined) // a Bot-file image: blob url, null = not found
  const [big, setBig] = useState(false)
  useEffect(() => {
    if (!own.length || staged || ctx?.html || !ctx?.agentId) return setBot(null)
    let dead = false
    setBot(undefined)
    void botImageUrl(ctx.agentId, ctx.ownerKind, src!, ctx.dir).then((u) => { if (!dead) setBot(u) }, () => { if (!dead) setBot(null) })
    return () => { dead = true }
  }, [src, ctx?.agentId, ctx?.ownerKind, ctx?.dir, staged]) // eslint-disable-line react-hooks/exhaustive-deps -- `own` derives from src and dir
  if (ctx && name && isEmbedSrc(name)) return <Embed name={name} />
  const { alt: a, w, h } = imgSize(alt)
  if (own.length && !staged && !ctx?.html && bot === undefined) return <span className="hint">{a.trim() || name}…</span>
  const remote = ctx?.html ? null : remoteImg(src) // a static export keeps <img>: markdownToHtml inlines each one as a data uri
  if (remote) return <a className="md-img-chip" href={remote.href} title={remote.href} onClick={(e) => { e.preventDefault(); noteVisit(remote.href); void window.desktop.openExternal(remote.href).catch(() => {}) }}><SiteIcon href={remote.href} fallback={<Icon name="image" size={13} />} /><span>{a.trim() || remote.hostname}</span></a>
  if (own.length && !staged && (ctx?.html || (ctx?.agentId && bot === null))) return <span className="hint">{t('Not found: {name}', { name })}</span>
  const shown = staged ?? bot ?? src ?? ''
  const mime = mediaMime(name)
  if (mime && !rz) return <MediaPlayer src={shown} mime={mime} name={a.trim() || name} />
  const img = <img src={shown} alt={a} title={title} width={w ? undefined : width} height={w ? undefined : height} style={w ? { width: w, height: h ?? 'auto', maxWidth: '100%' } : undefined} {...(rz ? {} : { className: 'md-zoomable', onClick: () => setBig(true) })} />
  if (!rz) return <>{img}{big && <ImageViewer src={shown} name={a.trim() || name.split('/').pop() || 'image'} onClose={() => setBig(false)} onAdd={ctx?.agentId ? (file) => { emit('composer-add-files', { agentId: ctx.agentId, files: [file] }); setBig(false) } : undefined} />}</>
  return (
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
