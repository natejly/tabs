import { attachRefusal, CODE_ATTACH_LIMITS as L, type CodeAttachKind, type CodeAttachmentRef, type CodeSession } from '@boathouse/protocol'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { Button, Spinner } from '../../../ui'
import { tabApi } from './api'
import { AttachPreview } from './AttachPreview'
import { lbAttrs } from './ToolThumbs'
import { t } from '../../../../../shared/i18n'
import { dragChipOut, stageChip } from '../../../lib/chipDrag'

const MB = 1024 * 1024
/** What a browser file is, from its type and name, only to refuse early. The server decides from the bytes. */
const guess = (f: File): CodeAttachKind => (/^image\/(png|jpeg|gif|webp)$/.test(f.type) ? 'image' : (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) && f.size <= L.pdfBytes ? 'pdf' : 'file')

export interface Pending { key: string; name: string; ref?: CodeAttachmentRef; preview?: string; busy?: boolean; /** The picked file itself, for its preview (a stashed draft has none). */ file?: File }

/** The files waiting in the composer: paste, drop or pick adds one (uploaded at once, checked on the server), the x removes it. */
export interface AttachIo { upload(f: File): Promise<CodeAttachmentRef>; unattach(id: string): Promise<unknown> }
/** The start page has no session yet: its files are staged under an id the start request then names (see NewTabCoding). Pass a stable `io` for it. */
export function useAttach(s: Pick<CodeSession, 'id' | 'engine' | 'live'>, io?: AttachIo) {
  const [items, setItems] = useState<Pending[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const urls = useRef(new Set<string>())
  useEffect(() => () => { for (const u of urls.current) URL.revokeObjectURL(u) }, [])
  const drop = (p: Pending) => { if (p.preview) { URL.revokeObjectURL(p.preview); urls.current.delete(p.preview) } }
  const add = useCallback(async (files: File[]) => {
    setNotice(null)
    if (!s.live) return setNotice('This session has closed. Send a message to wake it, then attach.')
    const room = L.perMessage - items.length
    if (files.length > room) setNotice(`A message takes at most ${L.perMessage} files.`)
    for (const f of files.slice(0, Math.max(0, room))) {
      const why = attachRefusal(s.engine, [guess(f)])
      if (why) { setNotice(why); continue }
      if (f.size > L.fileBytes) { setNotice(`${f.name || 'That file'} is over the ${L.fileBytes / MB} MB limit.`); continue }
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const preview = guess(f) === 'image' ? URL.createObjectURL(f) : undefined
      if (preview) urls.current.add(preview)
      setItems((a) => [...a, { key, name: f.name || 'pasted file', file: f, preview, busy: true }])
      try { const ref = await (io ? io.upload(f) : tabApi.upload(s.id, f)); setItems((a) => a.map((x) => (x.key === key ? { ...x, ref, busy: false } : x))) } catch (e) {
        setNotice(errText(e)); setItems((a) => { a.filter((x) => x.key === key).forEach(drop); return a.filter((x) => x.key !== key) })
      }
    }
  }, [s.id, s.engine, s.live, items.length, io]) // eslint-disable-line react-hooks/exhaustive-deps -- drop only touches refs
  const remove = (key: string) => setItems((a) => {
    const p = a.find((x) => x.key === key)
    if (p) { drop(p); if (p.ref) void (io ? io.unattach(p.ref.id) : tabApi.unattach(s.id, p.ref.id)).catch(() => {}) }
    return a.filter((x) => x.key !== key)
  })
  const clear = () => setItems((a) => { a.forEach(drop); return [] })
  /** Put already-uploaded files back (a stashed draft): no upload, no preview. */
  const restore = (refs: CodeAttachmentRef[]) => setItems((a) => [...a, ...refs.map((ref) => ({ key: ref.id, name: ref.name, ref }))])
  return { items, notice, setNotice, add, remove, clear, restore, ids: items.flatMap((x) => (x.ref ? [x.ref.id] : [])), busy: items.some((x) => x.busy) }
}

/** The strip above the box: a thumbnail for a picture, an icon and a name for the rest. */
export function AttachStrip({ items, onRemove, sessionId }: { items: Pending[]; onRemove(key: string): void; /** For a restored draft's files, which are only on the server. */ sessionId?: string }) {
  const [open, setOpen] = useState<Pending>()
  if (!items.length) return null
  return (
    <>
    <ul className="ct-att" aria-label={t('Attached files')} data-testid="ct-attach-strip">
      {items.map((p) => (
        <li key={p.key} className="ct-att-chip" data-kind={p.ref?.kind} data-testid="ct-attach">
          {p.preview ? <img src={p.preview} alt="" className="ct-att-img" /> : <span className="ct-att-ico"><Icon name="file" size={14} /></span>}
          {p.file || (sessionId && p.ref) ? <Button size="sm" variant="ghost" className="ct-att-open" aria-label={t('Preview {v0}', { v0: p.name })} onClick={() => setOpen(p)}><span className="ct-att-name truncate">{p.name}</span></Button> : <span className="ct-att-name truncate">{p.name}</span>}
          {p.busy ? <Spinner label={t('Uploading')} /> : <Button size="sm" variant="ghost" icon="x" className="ct-att-x" aria-label={`Remove ${p.name}`} onClick={() => onRemove(p.key)} />}
        </li>
      ))}
    </ul>
    {open && <AttachPreview name={open.name} load={() => (open.file ? Promise.resolve(open.file) : tabApi.attachment(sessionId!, open.ref!.id))} onClose={() => setOpen(undefined)} />}
    </>
  )
}

export interface Row { key: string; label: string; desc?: string; /** Starts a section with this heading. */ group?: string }
/** The @ and / lists: arrow keys and Enter are handled by the textarea, which keeps focus. */
export function Picker({ rows, active, onPick, label, testid }: { rows: Row[]; active: number; onPick(i: number): void; label: string; testid: string }) {
  const ref = useRef<HTMLUListElement>(null)
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [active])
  return (
    <ul ref={ref} className="ct-pick" role="listbox" aria-label={label} data-testid={testid}>
      {rows.length === 0 && <li className="ct-pick-none">{t('Nothing matches')}</li>}
      {rows.map((r, i) => (
        <Fragment key={r.key}>
        {r.group && <li role="presentation" className="ct-pick-group">{r.group}</li>}
        <li role="option" aria-selected={i === active} className="ct-pick-row" onMouseDown={(e) => { e.preventDefault(); onPick(i) }}>
          <span className="ct-pick-label truncate">{r.label}</span>
          {r.desc && <span className="ct-pick-desc truncate">{r.desc}</span>}
        </li>
        </Fragment>
      ))}
    </ul>
  )
}

/** The `@word` the caret is in (start of the box or after a space), or undefined. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | undefined {
  const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : undefined
}

/** A sent file in the transcript: the picture as a thumbnail (fetched with the session's own sign-in), anything else as a named chip. */
export function SentFile({ sessionId, a }: { sessionId: string; a: CodeAttachmentRef }) {
  const [open, setOpen] = useState(false)
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    if (a.kind !== 'image') return
    let url: string | undefined, dead = false
    void tabApi.attachment(sessionId, a.id).then((b) => { if (dead) return; url = URL.createObjectURL(b); setSrc(url) }).catch(() => {})
    return () => { dead = true; if (url) URL.revokeObjectURL(url) }
  }, [sessionId, a.id, a.kind])
  const chipKey = `${a.id}-${sessionId}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
  if (a.kind === 'image') return <button type="button" className="tl-imgbtn" aria-label={`Preview ${a.name}`} {...lbAttrs('att', a)}>{src ? <img className="ct-sent-img" src={src} alt={a.name} title={a.name} loading="lazy" data-testid="ct-thumb" /> : <span className="ct-sent-img ct-sent-wait" aria-label={`Loading ${a.name}`} />}</button>
  return (
    <>
      <span className="ct-att-chip" data-testid="ct-sent-file" draggable onPointerEnter={() => stageChip(chipKey, a.name, () => tabApi.attachment(sessionId, a.id))} onDragStart={(e) => dragChipOut(e, chipKey, a.name)}><span className="ct-att-ico"><Icon name="file" size={14} /></span><Button size="sm" variant="ghost" className="ct-att-open" aria-label={t('Preview {v0}', { v0: a.name })} onClick={() => setOpen(true)}><span className="ct-att-name truncate">{a.name}</span></Button></span>
      {open && <AttachPreview name={a.name} load={() => tabApi.attachment(sessionId, a.id)} onClose={() => setOpen(false)} />}
    </>
  )
}
