import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errText } from '../../../api'
import { Markdown } from '../../../components/Markdown'
import { MermaidBlock } from '../../../components/MermaidBlock'
import { Banner, Button, Skeleton } from '../../../ui'
import { toggleTask } from '../../../lib/taskToggle'
import { viewApi } from './viewApi'

const ext = (name: string): string => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '')
export const MEDIA = {
  image: new Set(['png', 'jpg', 'jpeg', 'jfif', 'gif', 'apng', 'webp', 'avif', 'bmp', 'ico', 'svg']),
  video: new Set(['mp4', 'webm', 'mov', 'm4v']),
  audio: new Set(['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'opus', 'aiff', 'weba']),
}
export const mediaKind = (name: string): 'image' | 'video' | 'audio' | null => (['image', 'video', 'audio'] as const).find((k) => MEDIA[k].has(ext(name))) ?? null
export const isMarkdownName = (name: string): boolean => ['md', 'mdx', 'markdown', 'mdown', 'mkd'].includes(ext(name))
export const isMermaidName = (name: string): boolean => ext(name) === 'mmd' || ext(name) === 'mermaid'
export const isNotebookName = (name: string): boolean => ext(name) === 'ipynb'

/** The file's bytes as an object URL. `stamp` (the size the list last saw) reloads it when the agent rewrites the file. */
function useBlobUrl(sessionId: string, path: string, stamp: number): { url?: string; err?: string } {
  const [s, setS] = useState<{ url?: string; err?: string }>({})
  useEffect(() => {
    let live = true, made: string | undefined
    viewApi.raw(sessionId, path).then((b) => { made = URL.createObjectURL(b); if (live) setS({ url: made }); else URL.revokeObjectURL(made) }, (e) => live && setS({ err: errText(e) }))
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [sessionId, path, stamp])
  return s
}

const flash = (set: (v: string | null) => void, v: string) => { set(v); setTimeout(() => set(null), 1500) }

/** Images (zoom, fit, actual size, copy image), video and audio of the worktree. */
export function MediaPreview({ sessionId, path, size }: { sessionId: string; path: string; size: number }) {
  const kind = mediaKind(path)!
  const { url, err } = useBlobUrl(sessionId, path, size)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => setZoom('fit'), [path])
  if (err) return <div className="fv-note"><Banner kind="error">{err}</Banner></div>
  if (!url) return <div className="fv-note"><Skeleton lines={3} /></div>
  if (kind === 'video') return <div className="fv-media"><video src={url} controls className="fv-video" /></div>
  if (kind === 'audio') return <div className="fv-media"><audio src={url} controls aria-label={path} /></div>
  const by = (f: number) => setZoom((z) => Math.min(8, Math.max(0.1, (z === 'fit' ? 1 : z) * f)))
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
        <Button size="sm" variant="ghost" aria-label="Zoom out" onClick={() => by(0.8)}>−</Button>
        <Button size="sm" variant="ghost" aria-label="Zoom in" onClick={() => by(1.25)}>+</Button>
        <Button size="sm" variant="ghost" onClick={() => setZoom('fit')}>Fit</Button>
        <Button size="sm" variant="ghost" onClick={() => setZoom(1)}>Actual size</Button>
        <Button size="sm" variant="ghost" onClick={() => void copyImage()}>Copy image</Button>
        <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(path).then(() => flash(setNote, 'Path copied'))}>Copy path</Button>
        {note && <span className="hint" role="status">{note}</span>}
      </div>
      <div className="fv-canvas" onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); by(e.deltaY < 0 ? 1.1 : 0.9) } }}> {/* a trackpad pinch arrives as ctrl+wheel */}
        <img src={url} alt={path.split('/').pop()} style={zoom === 'fit' ? { maxWidth: '100%', maxHeight: '100%' } : { width: `${zoom * 100}%`, maxWidth: 'none' }} />
      </div>
    </div>
  )
}

/** Markdown rendered; a click on a task checkbox hands its index to `onToggle`, which writes the file. */
export function MarkdownPreview({ text, onToggle }: { text: string; onToggle?: (next: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { // the renderer draws checkboxes disabled; make them clickable when the file is writable
    const boxes = [...(box.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])]
    boxes.forEach((b, i) => {
      b.disabled = !onToggle
      b.onchange = () => { const next = toggleTask(text, i); if (next !== null) onToggle?.(next); else b.checked = !b.checked }
    })
  })
  return <div className="fv-md" ref={box} data-testid="files-markdown"><Markdown text={text} /></div>
}

interface Cell { cell_type?: string; source?: string | string[]; execution_count?: number | null; outputs?: { output_type?: string; name?: string; text?: string | string[]; data?: Record<string, string | string[]>; ename?: string; evalue?: string }[] }
const j = (v: string | string[] | undefined): string => (Array.isArray(v) ? v.join('') : v ?? '')
const PNG = /^[A-Za-z0-9+/=\s]+$/

/** Saved cells and outputs only. Code is never run; HTML outputs show as text. */
export function NotebookPreview({ text }: { text: string }) {
  const cells = useMemo<Cell[] | null>(() => { try { const c = (JSON.parse(text) as { cells?: unknown }).cells; return Array.isArray(c) ? (c as Cell[]) : null } catch { return null } }, [text])
  if (!cells) return <div className="fv-note"><Banner kind="error">This is not a readable notebook.</Banner></div>
  return (
    <div className="fv-nb" data-testid="files-notebook">
      <p className="hint fv-note">Saved outputs only. Code is never executed.</p>
      {cells.map((c, i) => {
        const outs: ReactNode[] = (c.outputs ?? []).map((o, k) => {
          const png = j(o.data?.['image/png']).replace(/\s/g, '')
          if (png && PNG.test(png)) return <img key={k} className="fv-nb-img" alt={`Output of cell ${i + 1}`} src={`data:image/png;base64,${png}`} />
          const t = o.output_type === 'error' ? `${o.ename ?? 'Error'}: ${o.evalue ?? ''}` : j(o.text) || j(o.data?.['text/plain']) || j(o.data?.['text/html'])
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

const CAP = 16 * 1024 * 1024
/** A file over the preview cap, read in 1 MB slices. `render` shows what is loaded so far. */
export function LargeText({ sessionId, path, size, render }: { sessionId: string; path: string; size: number; render: (text: string) => ReactNode }) {
  const [text, setText] = useState('')
  const [next, setNext] = useState<number | null>(0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const more = async (from: number) => {
    setBusy(true)
    try { const r = await viewApi.range(sessionId, path, from); setText((t) => t + r.text); setNext(r.next !== null && r.next < CAP ? r.next : null) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  useEffect(() => { setText(''); setNext(0); setErr(null); void more(0) }, [sessionId, path]) // eslint-disable-line react-hooks/exhaustive-deps -- reload from the top for a new file
  return (
    <>
      {err && <div className="fv-note"><Banner kind="error">{err}</Banner></div>}
      <p className="hint fv-note">Large file: showing {(text.length / 1024).toFixed(0)} KB of {(size / 1024 / 1024).toFixed(1)} MB. Read only.
        {next !== null && <> <Button size="sm" variant="ghost" disabled={busy} onClick={() => void more(next)}>Load more</Button></>}
        {next === null && text.length > 0 && size > CAP && ' Stopped at 16 MB; open it in your editor for the rest.'}</p>
      {render(text)}
    </>
  )
}
