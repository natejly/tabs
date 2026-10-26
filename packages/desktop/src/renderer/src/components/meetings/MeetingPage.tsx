import type { Meeting, MeetingSegment, MeetingSpeaker, RetrievalHit } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { on } from '../../lib/bus'
import { clock, LOST_AUDIO, MIC_ONLY_NOTE, nearestSegment, pillLabel, writingLabel } from '../../lib/meetings/text'
import { recorder } from '../../lib/meetings/recorder'
import type { PanelItem } from '../../lib/panel'
import { Spinner, useNow } from '../../ui'
import { Markdown } from '../Markdown'
import { useRecorder } from './hooks'

/** The meeting in the side viewer: notes and transcript. Live adds Stop; an ended meeting offers its notes file and Regenerate. */
export function MeetingPage({ item }: { item: PanelItem }) {
  const r = useRecorder()
  const live = r.meeting?.id === item.id && r.phase !== 'idle'
  return live ? <Live /> : <Past id={item.id} title={item.title} />
}

function Live() {
  const r = useRecorder()
  const { openBeside } = useApp()
  const m = r.meeting!
  const now = useNow(1000, r.phase === 'recording')
  const recording = r.phase === 'recording'
  const [gone, setGone] = useState<Set<string>>(new Set())
  const open = (h: RetrievalHit) => { if (h.fileId) openBeside({ type: 'file', id: h.fileId, title: h.title, kind: 'md' }, h.agentId ?? m.agentId) }
  const hints = r.hints.filter((h) => !gone.has(h.id))
  return (
    <div className="mt-page">
      <header className="mt-head">
        <h2 className="truncate">{m.title}</h2>
        {recording && <span className="mt-chip"><span className="mt-dot" aria-hidden="true" />{pillLabel(now - r.localStart, r.hasThem)}</span>}
      </header>
      {!r.hasThem && <p className="mt-note" role="note">{MIC_ONLY_NOTE}</p>}
      {r.lostAudio && <p className="mt-note warn" role="alert">{LOST_AUDIO}</p>}
      {r.error && <p className="error-text" role="alert">{errText(r.error)}</p>}
      <div className="mt-cols">
        <div className="mt-col">
          <textarea
            className="mt-notes" aria-label="Meeting notes" value={r.notes} disabled={!recording}
            placeholder="Rough notes"
            onChange={(e) => recorder.setNotes(e.target.value)}
          />
          <Expanded text={r.expanded} busy={r.expanding} />
        </div>
        <div className="mt-col">
          {r.prefs.liveAnswers && hints.length > 0 && (
            <div className="mt-hints">
              {hints.map((h) => <HintCard key={h.id} title={h.query} hits={h.hits.slice(0, 1)} open={open} onDismiss={() => setGone(new Set(gone).add(h.id))} />)}
            </div>
          )}
          <Transcript meetingId={m.id} segments={r.segments} speakers={r.speakers} onRenamed={() => void recorder.refreshSpeakers()} />
        </div>
      </div>
      <footer className="mt-foot">
        {recording
          ? <button className="btn danger" onClick={() => void recorder.stop()}>Stop</button>
          : <span className="row gap-2"><Spinner label="Writing your notes" /><span>{writingLabel(m.pending)}</span></span>}
        {recording && <More><button type="button" className="btn sm" role="menuitem" disabled={r.expanding} onClick={() => void recorder.expandNow()}>Expand</button></More>}
      </footer>
    </div>
  )
}

function Past({ id, title }: { id: string; title: string }) {
  const { openBeside } = useApp()
  const [m, setM] = useState<Meeting | null>(null)
  const [segments, setSegments] = useState<MeetingSegment[]>([])
  const [speakers, setSpeakers] = useState<MeetingSpeaker[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [expanding, setExpanding] = useState(false)
  const loadSpeakers = () => { api.meetingSpeakers(id).then(setSpeakers).catch(() => {}) }
  useEffect(() => {
    setErr(null)
    api.meeting(id).then(setM).catch((e) => setErr(errText(e)))
    api.meetingSegments(id).then(setSegments).catch(() => {})
    loadSpeakers()
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  const regenerate = async () => {
    setBusy(true); setErr(null)
    try { await api.meetingSummarize(id); setM(await api.meeting(id)) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const expand = async () => {
    setExpanding(true); setErr(null)
    try { const { markdown } = await api.meetingExpand(id); setM((x) => (x ? { ...x, expanded: markdown } : x)) } catch (e) { setErr(errText(e)) } finally { setExpanding(false) }
  }
  return (
    <div className="mt-page">
      <header className="mt-head"><h2 className="truncate">{m?.title ?? title}</h2>{m && <span className="mt-chip">{m.state === 'ended' ? 'Ended' : m.state === 'failed' ? 'Failed' : m.state === 'processing' ? 'Writing notes…' : 'Recording elsewhere'}</span>}</header>
      {err && <p className="error-text" role="alert">{err}</p>}
      {m?.error && <p className="error-text" role="alert">{errText(m.error)}</p>}
      <div className="mt-cols">
        <div className="mt-col">
          <textarea className="mt-notes" aria-label="Meeting notes" readOnly value={m?.notes ?? ''} />
          <Expanded text={m?.expanded ?? ''} busy={expanding} />
        </div>
        <div className="mt-col">
          <Transcript meetingId={id} segments={segments} speakers={speakers} onRenamed={loadSpeakers} />
        </div>
      </div>
      <footer className="mt-foot">
        {m?.fileId && <button className="btn" onClick={() => openBeside({ type: 'file', id: m.fileId!, title: `${m.title}.md`, kind: 'md' }, m.agentId)}>Open notes</button>}
        {m && m.state !== 'recording' && <More>
          <button type="button" className="btn sm" role="menuitem" disabled={expanding} onClick={() => void expand()}>Expand</button>
          <button type="button" className="btn sm" role="menuitem" disabled={busy} aria-busy={busy} onClick={() => void regenerate()}>Regenerate</button>
        </More>}
      </footer>
    </div>
  )
}

function More({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn sm ghost" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((v) => !v)}>More</button>
      {open && <span className="row gap" role="menu">{children}</span>}
    </>
  )
}

function Expanded({ text, busy }: { text: string; busy: boolean }) {
  if (!text && !busy) return null
  return (
    <section className="mt-expanded" aria-label="Expanded notes">
      <div className="row gap-2"><strong className="grow">Expanded notes</strong>{busy && <span className="hint">Expanding…</span>}</div>
      {text && <Markdown text={text} />}
    </section>
  )
}

function HintCard({ title, hits, open, onDismiss }: { title: string; hits: RetrievalHit[]; open(h: RetrievalHit): void; onDismiss(): void }) {
  return (
    <div className="mt-hint">
      <div className="row gap-2"><strong className="grow truncate">{title.length > 90 ? `${title.slice(0, 90)}…` : title}</strong><button className="btn sm ghost" aria-label="Dismiss" onClick={onDismiss}>×</button></div>
      {hits.length === 0 && <p className="hint">Nothing found.</p>}
      {hits.map((h, i) => (
        <div key={i} className="stack">
          <span>{h.snippet}</span>
          <span className="row gap-2"><span className="hint grow truncate">{h.title}</span><button className="btn sm" disabled={!h.fileId} onClick={() => open(h)}>Open</button></span>
        </div>
      ))}
    </div>
  )
}

/** The transcript column: speaker names (click to rename), and a seek highlight. */
function Transcript({ meetingId, segments, speakers, onRenamed }: { meetingId: string; segments: MeetingSegment[]; speakers: MeetingSpeaker[]; onRenamed(): void }) {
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
    if (s.track === 'me') return <strong>Me</strong>
    if (!s.speaker) return <strong>Them</strong>
    if (editing === s.speaker) {
      return <input className="mt-rename" aria-label="Speaker name" autoFocus defaultValue={names.get(s.speaker) ?? ''} onBlur={(e) => { if (e.target.dataset.done) return; e.target.dataset.done = '1'; void rename(s.speaker!, e.target.value) }} // once: Enter blurs, and removal can blur again
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.dataset.done = '1'; setEditing(null) } }} />
    }
    return <button className="mt-speaker" title="Rename" onClick={() => setEditing(s.speaker!)}>{names.get(s.speaker) ?? 'Them'}</button>
  }
  return (
    <div className="mt-transcript" aria-label="Transcript">
      {err && <p className="error-text" role="alert">{err}</p>}
      {segments.length === 0 ? <p className="hint">Lines appear about 30 seconds after someone speaks.</p> : (
        <ul>{segments.map((s) => (
          <li key={s.id} ref={(el) => { if (el) rows.current.set(s.id, el); else rows.current.delete(s.id) }} className={hl === s.id ? 'mt-hl' : undefined}>
            <span className="tnum muted">{clock(s.t0)}</span> {who(s)} {s.text}
          </li>
        ))}</ul>
      )}
    </div>
  )
}
