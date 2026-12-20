import type { MeetingSegment, MeetingSpeaker, RetrievalHit } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../../api'
import { on } from '../../lib/bus'
import { clock, nearestSegment } from './lib/text'
import { Markdown } from '../../components/Markdown'
import { Button, Tip } from '../../ui'
import { t } from '../../../../shared/i18n'

export function More({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((v) => !v)} variant="ghost" size="sm">{t('More')}</Button>
      {open && <span className="row gap" role="menu">{children}</span>}
    </>
  )
}

export function Expanded({ text, busy }: { text: string; busy: boolean }) {
  if (!text && !busy) return null
  return (
    <section className="mt-expanded" aria-label={t('Expanded notes')}>
      <div className="row gap-2"><strong className="grow">{t('Expanded notes')}</strong>{busy && <span className="hint">{t('Expanding…')}</span>}</div>
      {text && <Markdown text={text} />}
    </section>
  )
}

export function HintCard({ title, hits, open, onDismiss }: { title: string; hits: RetrievalHit[]; open(h: RetrievalHit): void; onDismiss(): void }) {
  return (
    <div className="mt-hint">
      <div className="row gap-2"><strong className="grow truncate">{title.length > 90 ? `${title.slice(0, 90)}…` : title}</strong><Button aria-label={t('Dismiss')} onClick={onDismiss} variant="ghost" size="sm">×</Button></div>
      {hits.length === 0 && <p className="hint">{t('Nothing found.')}</p>}
      {hits.map((h, i) => (
        <div key={i} className="stack">
          <span>{h.snippet}</span>
          <span className="row gap-2"><span className="hint grow truncate">{h.title}</span><Button disabled={!h.fileId} onClick={() => open(h)} size="sm">{t('Open')}</Button></span>
        </div>
      ))}
    </div>
  )
}

/** The transcript column: speaker names (click to rename), and a seek highlight. */
export function Transcript({ meetingId, segments, speakers, onRenamed }: { meetingId: string; segments: MeetingSegment[]; speakers: MeetingSpeaker[]; onRenamed(): void }) {
  const names = new Map(speakers.map((s) => [s.id, s.name]))
  const [hl, setHl] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const rows = useRef(new Map<string, HTMLLIElement>())
  const segs = useRef(segments)
  segs.current = segments
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const off = on('meeting:seek', (d) => {
      const { id, t: ms } = d as { id: string; t: number }
      const s = id === meetingId ? nearestSegment(segs.current, ms) : null
      if (!s) return
      rows.current.get(s.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      setHl(s.id); clearTimeout(t); t = setTimeout(() => setHl(null), 2000)
    })
    return () => { off(); clearTimeout(t) }
  }, [meetingId])
  const rename = async (id: string, name: string) => {
    setEditing(null)
    const n = name.trim()
    if (!n || n === names.get(id)) return
    try { await api.renameSpeaker(id, n); setErr(null); onRenamed() } catch (e) { setErr(errText(e)) }
  }
  const who = (s: MeetingSegment) => {
    if (s.track === 'me') return <strong>{t('Me')}</strong>
    if (!s.speaker) return <strong>{t('Them')}</strong>
    if (editing === s.speaker) {
      return <input className="mt-rename" aria-label={t('Speaker name')} autoFocus defaultValue={names.get(s.speaker) ?? ''} onBlur={(e) => { if (e.target.dataset.done) return; e.target.dataset.done = '1'; void rename(s.speaker!, e.target.value) }} // once: Enter blurs, and removal can blur again
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.dataset.done = '1'; setEditing(null) } }} />
    }
    return <Tip label={t('Rename')}><button className="mt-speaker" onClick={() => setEditing(s.speaker!)}>{names.get(s.speaker) ?? t('Them')}</button></Tip>
  }
  return (
    <div className="mt-transcript" aria-label={t('Transcript')}>
      {err && <p className="error-text" role="alert">{err}</p>}
      {segments.length === 0 ? <p className="hint">{t('Lines appear about 30 seconds after someone speaks.')}</p> : (
        <ul>{segments.map((s) => (
          <li key={s.id} ref={(el) => { if (el) rows.current.set(s.id, el); else rows.current.delete(s.id) }} className={hl === s.id ? 'mt-hl' : undefined}>
            <span className="tnum muted">{clock(s.t0)}</span> {who(s)} {s.text}
          </li>
        ))}</ul>
      )}
    </div>
  )
}
