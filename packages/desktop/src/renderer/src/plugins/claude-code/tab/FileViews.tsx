import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errText } from '../../../api'
import { Markdown } from '../../../components/Markdown'
import { MermaidBlock } from '../../../components/MermaidBlock'
import { Banner, Button, Skeleton } from '../../../ui'
import { toggleTask } from '../../../lib/taskToggle'
import { peaks, slugOf } from '../../../lib/fileText'
import { loadHighlight } from '../../../components/Markdown'
import { langOf } from '../../../lib/fileReview'
import { viewApi } from './viewApi'
import { t as tl, localeTag } from '../../../../../shared/i18n'

const ext = (name: string): string => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '')
export const MEDIA = {
  image: new Set(['png', 'jpg', 'jpeg', 'jfif', 'gif', 'apng', 'webp', 'avif', 'bmp', 'ico', 'svg', 'heic', 'heif', 'tif', 'tiff']),
  video: new Set(['mp4', 'webm', 'mov', 'm4v']),
  audio: new Set(['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'opus', 'aiff', 'weba']),
}
export const mediaKind = (name: string): 'image' | 'video' | 'audio' | null => (['image', 'video', 'audio'] as const).find((k) => MEDIA[k].has(ext(name))) ?? null
export const isMarkdownName = (name: string): boolean => ['md', 'mdx', 'markdown', 'mdown', 'mkd'].includes(ext(name))
export const isMermaidName = (name: string): boolean => ext(name) === 'mmd' || ext(name) === 'mermaid'
export const isNotebookName = (name: string): boolean => ext(name) === 'ipynb'

/** The file's bytes as an object URL. `stamp` (size and change time the list last saw) reloads it when the agent rewrites the file. */
function useBlobUrl(sessionId: string, path: string, stamp: string): { url?: string; blob?: Blob; err?: string } {
  const [s, setS] = useState<{ url?: string; blob?: Blob; err?: string }>({})
  useEffect(() => {
    let live = true, made: string | undefined
    viewApi.raw(sessionId, path).then((b) => { made = URL.createObjectURL(b); if (live) setS({ url: made, blob: b }); else URL.revokeObjectURL(made) }, (e) => live && setS({ err: errText(e) }))
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [sessionId, path, stamp])
  return s
}

const flash = (set: (v: string | null) => void, v: string) => { set(v); setTimeout(() => set(null), 1500) }

const fmt = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const WAVE_MAX = 48 * 1024 * 1024 // decoding a longer file for the waveform costs too much memory

/** Audio with a waveform you can click or drag to seek; Space plays, the arrow keys seek 5 s, Home and End jump. A file the engine cannot decode gets a "No preview" card with Save. */
function AudioPlayer({ url, blob, path, onSave }: { url: string; blob?: Blob; path: string; onSave?(): void }) {
  const a = useRef<HTMLAudioElement>(null)
  const [bars, setBars] = useState<number[] | null>(null)
  const [bad, setBad] = useState(false)
  const [t, setT] = useState(0), [dur, setDur] = useState(0), [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (!blob) return
    let live = true
    if (blob.size > WAVE_MAX) { setBars([]); return }
    blob.arrayBuffer().then(async (buf) => {
      const ctx = new AudioContext()
      try { const d = await ctx.decodeAudioData(buf); if (live) setBars(peaks(d.getChannelData(0), 96)) } finally { void ctx.close() }
    }).catch(() => live && setBad(true))
    return () => { live = false }
  }, [blob])
  if (bad) return <div className="fv-media"><p className="hint" data-testid="files-audio-bad">{tl('No preview for this audio.')} {onSave && <Button size="sm" variant="ghost" onClick={onSave}>{tl('Save')}</Button>}</p></div>
  const seek = (to: number) => { if (a.current && dur) a.current.currentTime = Math.max(0, Math.min(dur, to)) }
  const toggle = () => { const el = a.current; if (el) void (el.paused ? el.play() : Promise.resolve(el.pause())).catch(() => {}) }
  const at = (e: React.PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * dur) }
  return (
    <div className="fv-media fv-audio" data-testid="files-audio">
      <audio ref={a} src={url} preload="metadata" aria-label={path} onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setBad(true)} />
      <Button size="sm" variant="ghost" aria-label={playing ? tl('Pause') : tl('Play')} onClick={toggle}>{playing ? tl('Pause') : tl('Play')}</Button>
      <div className="fv-wave" role="slider" tabIndex={0} aria-label={tl('Seek')} aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(t)} aria-valuetext={`${fmt(t)} of ${fmt(dur)}`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e) }} onPointerMove={(e) => { if (e.buttons) at(e) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') seek(t - 5); else if (e.key === 'ArrowRight') seek(t + 5); else if (e.key === 'Home') seek(0); else if (e.key === 'End') seek(dur); else if (e.key === ' ') toggle(); else return
          e.preventDefault()
        }}>
        {(bars?.length ? bars : Array.from({ length: 96 }, () => 0.08)).map((v, i, all) => <span key={i} data-played={dur > 0 && i / all.length < t / dur ? '' : undefined} style={{ height: `${Math.max(6, v * 100)}%` }} />)}
      </div>
      <span className="hint tnum">{fmt(t)} / {fmt(dur)}</span>
    </div>
  )
}

/** Images (zoom, fit, actual size, copy and save), video and audio of the worktree. `cwd` is set when the files are on this computer. */
export function MediaPreview({ sessionId, path, stamp, cwd, onSave }: { sessionId: string; path: string; stamp?: string; cwd?: string; onSave?(): void }) {
  const kind = mediaKind(path)!
  const { url, blob, err } = useBlobUrl(sessionId, path, stamp ?? '')
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => setZoom('fit'), [path])
  if (err) return <div className="fv-note"><Banner kind="error">{err}</Banner></div>
  if (!url) return <div className="fv-note"><Skeleton lines={3} /></div>
  if (kind === 'video') return <div className="fv-media fv-videobox"><video src={url} controls className="fv-video" />{onSave && <Button size="sm" variant="ghost" data-testid="files-save-media" onClick={onSave}>{tl('Save video')}</Button>}</div>
  if (kind === 'audio') return <AudioPlayer url={url} blob={blob} path={path} onSave={onSave} />
  const by = (f: number) => setZoom((z) => Math.min(8, Math.max(0.1, (z === 'fit' ? 1 : z) * f)))
  const copyText = (label: string, t: string) => void navigator.clipboard.writeText(t).then(() => flash(setNote, label))
  const copyImage = async () => {
    try { // the clipboard takes PNG: draw anything else onto a canvas first
      const img = document.createElement('img'); img.src = url; await img.decode()
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d')!.drawImage(img, 0, 0)
      const png = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('x'))), 'image/png'))
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); flash(setNote, 'Copied')
    } catch { flash(setNote, 'Could not copy') }
  }
  return (
    <div className="fv-image" data-testid="files-image">
      <div className="fv-tools">
        <Button size="sm" variant="ghost" aria-label={tl('Zoom out')} onClick={() => by(0.8)}>−</Button>
        <Button size="sm" variant="ghost" aria-label={tl('Zoom in')} onClick={() => by(1.25)}>+</Button>
        <Button size="sm" variant="ghost" onClick={() => setZoom('fit')}>{tl('Fit')}</Button>
        <Button size="sm" variant="ghost" onClick={() => setZoom(1)}>{tl('Actual size')}</Button>
        <Button size="sm" variant="ghost" onClick={() => void copyImage()}>{tl('Copy image')}</Button>
        {onSave && <Button size="sm" variant="ghost" onClick={onSave}>{tl('Save image')}</Button>}
        {cwd && <Button size="sm" variant="ghost" onClick={() => copyText('Path copied', `${cwd}/${path}`)}>{tl('Copy full path')}</Button>}
        <Button size="sm" variant="ghost" onClick={() => copyText('Path copied', path)}>{tl('Copy relative path')}</Button>
        {cwd && <Button size="sm" variant="ghost" onClick={() => copyText('URL copied', `file://${`${cwd}/${path}`.split('/').map(encodeURIComponent).join('/')}`)}>{tl('Copy URL')}</Button>}
        {note && <span className="hint" role="status">{note}</span>}
      </div>
      <div className="fv-canvas" onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); by(e.deltaY < 0 ? 1.1 : 0.9) } }}> {/* a trackpad pinch arrives as ctrl+wheel */}
        <img src={url} alt={path.split('/').pop()} style={zoom === 'fit' ? { maxWidth: '100%', maxHeight: '100%' } : { width: `${zoom * 100}%`, maxWidth: 'none' }} />
      </div>
    </div>
  )
}

/** Find in file: highlights every match in `root` with the engine's text highlights (no markup is changed), counts them and steps with Enter / Shift+Enter. */
function FindBar({ root, rev, onClose }: { root: React.RefObject<HTMLElement | null>; rev: unknown; onClose(): void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const ranges = useMemo(() => {
    const el = root.current, needle = q.toLowerCase()
    if (!el || !needle) return []
    const out: Range[] = []
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n && out.length < 2000; n = w.nextNode()) {
      const d = (n as Text).data.toLowerCase()
      for (let at = d.indexOf(needle); at !== -1 && out.length < 2000; at = d.indexOf(needle, at + needle.length)) { const r = document.createRange(); r.setStart(n, at); r.setEnd(n, at + needle.length); out.push(r) }
    }
    return out
  }, [q, rev, root])
  const cur = ranges.length ? ((i % ranges.length) + ranges.length) % ranges.length : 0
  useEffect(() => {
    const hl = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
    if (!hl || !H) return
    hl.set('fv-find', new H(...ranges))
    if (ranges[cur]) { hl.set('fv-find-cur', new H(ranges[cur]!)); ranges[cur]!.startContainer.parentElement?.scrollIntoView({ block: 'center' }) } else hl.delete('fv-find-cur')
    return () => { hl.delete('fv-find'); hl.delete('fv-find-cur') }
  }, [ranges, cur])
  return (
    <div className="fv-find" role="search" data-testid="files-find">
      <input className="ui-field ui-input" autoFocus type="search" value={q} aria-label={tl('Find in file')} placeholder={tl('Find in file')} spellCheck={false}
        onChange={(e) => { setQ(e.target.value); setI(0) }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } else if (e.key === 'Enter') { e.preventDefault(); setI(i + (e.shiftKey ? -1 : 1)) } }} />
      <span className="hint tnum" role="status">{q ? (ranges.length ? `${cur + 1} / ${ranges.length}` : tl('No matches')) : ''}</span>
      <Button size="sm" variant="ghost" aria-label={tl('Previous match')} disabled={!ranges.length} onClick={() => setI(i - 1)}>↑</Button>
      <Button size="sm" variant="ghost" aria-label={tl('Next match')} disabled={!ranges.length} onClick={() => setI(i + 1)}>↓</Button>
      <Button size="sm" variant="ghost" aria-label={tl('Close find')} onClick={onClose}>×</Button>
    </div>
  )
}

const IMG_SRC = /!\[[^\]]*\]\(\s*<?([^)\s>]+)|<img\b[^>]*?\bsrc=["']([^"']+)/g
/** `docDir/rel` normalised, or null when it leaves the worktree. */
export function resolveRel(docDir: string, rel: string): string | null {
  const out: string[] = docDir ? docDir.split('/') : []
  for (const seg of rel.split('/')) { if (seg === '..') { if (!out.length) return null; out.pop() } else if (seg && seg !== '.') out.push(seg) }
  return out.join('/')
}
/** Blob urls of the document's relative images, keyed by the src as written (decoded), the way Markdown's `embeds.images` wants them. */
function useDocImages(sessionId: string | undefined, path: string | undefined, text: string): Record<string, string> | undefined {
  const [imgs, setImgs] = useState<Record<string, string> | undefined>()
  useEffect(() => {
    if (!sessionId || path === undefined) return
    const dir = path.split('/').slice(0, -1).join('/')
    const srcs = new Set<string>()
    for (const m of text.matchAll(IMG_SRC)) { const x = m[1] ?? m[2]; if (x && !/^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(x)) srcs.add(x) }
    if (!srcs.size) return setImgs(undefined)
    let live = true; const made: string[] = []
    void Promise.all([...srcs].map(async (src) => {
      let dec = src; try { dec = decodeURIComponent(src) } catch { /* as written */ }
      const rel = resolveRel(dir, dec.split(/[?#]/)[0]!)
      if (rel === null || !mediaKind(rel)) return null
      try { const u = URL.createObjectURL(await viewApi.raw(sessionId, rel)); made.push(u); return [dec, u] as const } catch { return null }
    })).then((r) => { if (live) setImgs(Object.fromEntries(r.filter((x): x is readonly [string, string] => !!x))); else made.forEach((u) => URL.revokeObjectURL(u)) })
    return () => { live = false; setTimeout(() => made.forEach((u) => URL.revokeObjectURL(u)), 0) }
  }, [sessionId, path, text])
  return imgs
}

/** Markdown rendered; a click on a task checkbox hands its new text to `onToggle`, which writes the file. Relative images load from the worktree, `#heading` links scroll, Cmd+F finds in the file, and the pane takes the keyboard (Space, PageDown, Home, End). */
export function MarkdownPreview({ text, onToggle, sessionId, path }: { text: string; onToggle?: (next: string) => void; sessionId?: string; path?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [find, setFind] = useState(false)
  const images = useDocImages(sessionId, path, text)
  const embeds = useMemo(() => (images ? { images } : undefined), [images])
  useLayoutEffect(() => { // the renderer draws checkboxes disabled; make them clickable when the file is writable
    const boxes = [...(box.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])]
    boxes.forEach((b, i) => {
      b.disabled = !onToggle
      b.onchange = () => { const next = toggleTask(text, i); if (next !== null) onToggle?.(next); else b.checked = !b.checked }
    })
    const seen = new Map<string, number>() // heading anchors, GitHub style
    box.current?.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6').forEach((h) => { h.id = slugOf(h.textContent ?? '', seen) })
  })
  useEffect(() => { box.current?.focus({ preventScroll: true }) }, [path])
  return (
    <div className="fv-mdwrap">
      {find && <FindBar root={box} rev={text} onClose={() => { setFind(false); box.current?.focus() }} />}
      <div className="fv-md" ref={box} tabIndex={0} aria-label={tl('Preview')} data-testid="files-markdown"
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); setFind(true) } else if (e.key === ' ' && e.target === e.currentTarget) { e.preventDefault(); e.currentTarget.scrollBy({ top: (e.shiftKey ? -1 : 1) * e.currentTarget.clientHeight * 0.9 }) } }}
        onClickCapture={(e) => {
          const a = (e.target as HTMLElement).closest?.('a')
          const href = a?.getAttribute('href')
          if (!a || !href?.startsWith('#') || !box.current) return
          e.preventDefault(); e.stopPropagation()
          let id = href.slice(1); try { id = decodeURIComponent(id) } catch { /* as written */ }
          box.current.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' })
        }}>
        <Markdown text={text} embeds={embeds} />
      </div>
    </div>
  )
}

interface Cell { cell_type?: string; source?: string | string[]; execution_count?: number | null; outputs?: { output_type?: string; name?: string; text?: string | string[]; data?: Record<string, string | string[]>; ename?: string; evalue?: string }[] }
const j = (v: string | string[] | undefined): string => (Array.isArray(v) ? v.join('') : v ?? '')
const PNG = /^[A-Za-z0-9+/=\s]+$/

/** Saved cells and outputs only. Code is never run; HTML outputs show as text. */
export function NotebookPreview({ text }: { text: string }) {
  const cells = useMemo<Cell[] | null>(() => { try { const c = (JSON.parse(text) as { cells?: unknown }).cells; return Array.isArray(c) ? (c as Cell[]) : null } catch { return null } }, [text])
  if (!cells) return <div className="fv-note"><Banner kind="error">{tl('This is not a readable notebook.')}</Banner></div>
  return (
    <div className="fv-nb" data-testid="files-notebook">
      <p className="hint fv-note">{tl('Saved outputs only. Code is never executed; HTML outputs are shown without scripts.')}</p>
      {cells.map((c, i) => {
        const outs: ReactNode[] = (c.outputs ?? []).map((o, k) => {
          for (const mime of ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml'] as const) {
            const b64 = j(o.data?.[mime]).replace(/\s/g, '')
            if (b64 && PNG.test(b64)) return <img key={k} className="fv-nb-img" alt={`Output of cell ${i + 1}`} src={`data:${mime};base64,${b64}`} />
          }
          const html = j(o.data?.['text/html'])
          if (html && !j(o.text)) return <iframe key={k} className="fv-nb-html" title={`Output of cell ${i + 1}`} sandbox="" srcDoc={html} /> // no scripts, no same-origin: markup only
          const t = o.output_type === 'error' ? `${o.ename ?? 'Error'}: ${o.evalue ?? ''}` : j(o.text) || j(o.data?.['text/plain'])
          return t ? <pre key={k} className="fv-nb-out">{t}</pre> : null
        })
        return (
          <section key={i} className="fv-nb-cell" data-kind={c.cell_type}>
            <span className="fv-nb-n tnum">{c.cell_type === 'code' ? `[${c.execution_count ?? ' '}]` : c.cell_type === 'markdown' ? 'md' : ''}</span>
            {c.cell_type === 'markdown' ? <div className="fv-nb-md"><Markdown text={j(c.source)} /></div> : <pre className="fv-nb-src">{j(c.source)}</pre>}
            {outs}
          </section>
        )
      })}
    </div>
  )
}

/** `.mmd` files as a diagram (MermaidBlock has its own source toggle). */
export function MermaidFile({ text, source }: { text: string; source: ReactNode }) {
  return <div className="fv-md"><MermaidBlock code={text} pending={false} source={source} /></div>
}

const CAP = 256 * 1024 * 1024 // what the viewer reads at most
const MAX_ROWS = 5_000_000
const HL_CAP = 64 * 1024 * 1024 // highlighting stops past this much loaded text
const BLOCK_LINES = 400
const SEEK_CAP = 32 * 1024 * 1024 // how far a linked line is looked for without being asked
interface Block { start: number; text: string; lines: number }

/** One run of lines: drawn while near the scroll view, a blank of its measured height otherwise, so a 256 MB file costs only what is on screen. */
function LargeBlock({ b, lang, root, line }: { b: Block; lang: string; /** The linked line, when it is in this run. */ line?: number; root: React.RefObject<HTMLDivElement | null> }) {
  const ref = useRef<HTMLDivElement>(null)
  const h = useRef(b.lines * 18 + 16) // 18px lines and the run's own padding
  const [on, setOn] = useState(b.start === 1)
  const [hl, setHl] = useState<typeof import('../../../lib/highlight') | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => { if (e!.isIntersecting) setOn(true); else { h.current = el.offsetHeight; setOn(false) } }, { root: root.current, rootMargin: '1200px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [root])
  useEffect(() => { if (on && lang) void loadHighlight().then(setHl).catch(() => {}) }, [on, lang])
  const body = useMemo(() => (on && hl && lang ? hl.highlightCode(lang, b.text) : null) ?? b.text, [on, hl, lang, b.text])
  return (
    <div ref={ref} className="fr-lblock" style={on ? undefined : { height: h.current }}>
      {line !== undefined && <div className="fr-hit" style={{ top: `calc(var(--s-2) + ${(line - b.start) * 1.5}em)` }} aria-hidden="true" />}
      {on && <>
        <pre className="fr-gutter" aria-hidden="true">{Array.from({ length: b.lines }, (_, i) => b.start + i).join('\n')}</pre>
        <pre className="fr-src"><code>{body}</code></pre>
      </>}
    </div>
  )
}

/**
 * A file over the preview cap, read in 1 MB slices as you scroll (the whole file up to 256 MB), cut into blocks of lines that are drawn only near the screen.
 * ponytail: the loaded text stays in memory (up to 256 MB); a block is highlighted on its own, so a string or comment that spans blocks is plain past the cut.
 * `remote`: the file is on another computer, so nothing loads until the owner asks ("Load anyway").
 */
export function LargeText({ sessionId, path, size, lang, onSave, remote, line }: { /** Reads on to this line, marks it and scrolls to it. */ line?: number; sessionId: string; path: string; size: number; lang: string; onSave(): void; remote?: boolean }) {
  const [blocks, setBlocks] = useState<Block[]>([])
  const [next, setNext] = useState<number | null>(0)
  const [err, setErr] = useState<string | null>(null)
  const [go, setGo] = useState(!remote)
  const [copied, setCopied] = useState(false)
  const busy = useRef(false)
  const carry = useRef({ text: '', lines: 0 }) // the unfinished last line of the slice before
  const due = useRef<number | null>(0) // the slice to read next: scrolling and a linked line both ask, and one of them can ask late
  const scroller = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const loaded = blocks.reduce((n, b) => n + b.text.length, 0)
  const rows = blocks.length ? blocks[blocks.length - 1]!.start + blocks[blocks.length - 1]!.lines - 1 : 0
  const more = useCallback(async (from: number) => {
    if (busy.current || from !== due.current) return
    busy.current = true
    try {
      const r = await viewApi.range(sessionId, path, from)
      const t = carry.current.text + r.text
      const cut = r.next === null ? t.length : t.lastIndexOf('\n') + 1 || t.length
      carry.current.text = t.slice(cut)
      due.current = r.next
      const lines = t.slice(0, cut).split('\n'); if (lines[lines.length - 1] === '') lines.pop()
      setBlocks((old) => {
        const out = [...old]
        let at = old.length ? old[old.length - 1]!.start + old[old.length - 1]!.lines : 1
        for (let i = 0; i < lines.length; i += BLOCK_LINES) { const part = lines.slice(i, i + BLOCK_LINES); out.push({ start: at, text: part.join('\n') + '\n', lines: part.length }); at += part.length }
        return out
      })
      setNext(r.next !== null && r.next < CAP ? r.next : null)
    } catch (e) { setErr(errText(e)); setNext(null) } finally { busy.current = false }
  }, [sessionId, path])
  useEffect(() => { setBlocks([]); carry.current = { text: '', lines: 0 }; due.current = 0; setNext(0); setErr(null); setGo(!remote) }, [sessionId, path, remote])
  useEffect(() => { // read on while the end is near the screen
    if (!go || next === null || rows >= MAX_ROWS) return
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => { if (e!.isIntersecting) void more(next) }, { root: scroller.current, rootMargin: '1500px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [go, next, more, rows, blocks.length])
  const seek = !!line && rows < line && (next === null || next < SEEK_CAP)
  useEffect(() => { if (go && seek && next !== null) void more(next) }, [go, seek, next, more, rows])
  const went = useRef<number | undefined>(undefined)
  useLayoutEffect(() => { // once per line: what loads later must not pull the reader back
    const el = scroller.current, hit = el?.querySelector<HTMLElement>('.fr-hit'), run = hit?.offsetParent
    if (!line || !el || !hit || !(run instanceof HTMLElement) || went.current === line) return
    went.current = line
    el.scrollTop = run.offsetTop + hit.offsetTop - 36 // layout offsets, not rects: a dialog still scaling in is a thousand pixels off this far down
  }, [line, rows, go])
  const done = next === null || rows >= MAX_ROWS
  return (
    <>
      {err && <div className="fv-note"><Banner kind="error">{err}</Banner></div>}
      <p className="hint fv-note" data-testid="files-large">{tl('Large file:')} {go ? tl('showing {loaded} MB of {size} MB ({rows} lines). Read only.', { loaded: (loaded / 1024 / 1024).toFixed(1), size: (size / 1024 / 1024).toFixed(1), rows: rows.toLocaleString(localeTag()) }) : tl('{size} MB on another computer. It is sent only if you ask.', { size: (size / 1024 / 1024).toFixed(1) })}{' '}
        {!go && <Button size="sm" variant="ghost" data-testid="files-load-anyway" onClick={() => setGo(true)}>{tl('Load anyway')}</Button>}
        {go && !done && <Button size="sm" variant="ghost" onClick={() => next !== null && void more(next)}>{tl('Load more')}</Button>}
        {go && blocks.length > 0 && <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(blocks.map((b) => b.text).join('')).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })}>{copied ? tl('Copied') : tl('Copy loaded text')}</Button>}
        <Button size="sm" variant="ghost" data-testid="files-save-large" onClick={onSave}>{tl('Save')}</Button>
        {go && done && (size > CAP || rows >= MAX_ROWS) && ` ${tl("Stopped at the viewer's limit; Save has the whole file.")}`}
        {loaded > HL_CAP && ` ${tl('Highlighting is off past 64 MB.')}`}
        {!!line && go && rows > 0 && rows < line && !err && (next === null ? (size > CAP ? '' : ` ${tl('Line {line} is past the end of this file.', { line })}`) : !seek ? ` ${tl('Line {line} is further down. Load more to reach it.', { line })}` : '')}</p>
      {go && (
        <div className="fr-code fr-large" ref={scroller} data-testid="files-code" tabIndex={0}>
          {blocks.map((b) => <LargeBlock key={b.start} b={b} lang={loaded > HL_CAP ? '' : lang} root={scroller} line={line && line >= b.start && line < b.start + b.lines ? line : undefined} />)}
          <div ref={sentinel} className="fr-lend" aria-hidden="true" />
        </div>
      )}
    </>
  )
}
