import type { Meeting } from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { clock, LOST_AUDIO, MIC_ONLY_NOTE, pillLabel, writingLabel } from '../../lib/meetings/text'
import { recorder } from '../../lib/meetings/recorder'
import type { PanelItem } from '../../lib/panel'
import { Spinner, useNow } from '../../ui'
import { useRecorder } from './hooks'

/** The meeting in the right pane: live notes, the transcript drawer and Stop; an ended meeting offers its notes and Regenerate. */
export function MeetingPage({ item }: { item: PanelItem }) {
  const r = useRecorder()
  const live = r.meeting?.id === item.id && r.phase !== 'idle'
  return live ? <Live /> : <Past id={item.id} title={item.title} />
}

function Live() {
  const r = useRecorder()
  const m = r.meeting!
  const now = useNow(1000, r.phase === 'recording')
  const recording = r.phase === 'recording'
  const lines = r.segments
  return (
    <div className="mt-page">
      <header className="mt-head">
        <h2 className="truncate">{m.title}</h2>
        {recording && <span className="mt-chip"><span className="mt-dot" aria-hidden="true" />{pillLabel(now - r.localStart, r.hasThem)}</span>}
      </header>
      {!r.hasThem && <p className="mt-note" role="note">{MIC_ONLY_NOTE}</p>}
      {r.lostAudio && <p className="mt-note warn" role="alert">{LOST_AUDIO}</p>}
      {r.error && <p className="error-text" role="alert">{r.error}</p>}
      <textarea
        className="mt-notes" aria-label="Meeting notes" value={r.notes} disabled={!recording}
        placeholder="Type rough notes. Boathouse fills in the detail afterwards."
        onChange={(e) => recorder.setNotes(e.target.value)}
      />
      <details className="mt-drawer">
        <summary>Live transcript{lines.length ? ` (${lines.length})` : ''}</summary>
        {lines.length === 0 ? <p className="hint">Lines appear about 30 seconds after someone speaks.</p> : (
          <ul>{lines.map((s) => <li key={s.id}><span className="tnum muted">{clock(s.t0)}</span> <strong>{s.track === 'me' ? 'Me' : 'Them'}</strong> {s.text}</li>)}</ul>
        )}
      </details>
      <footer className="mt-foot">
        {recording
          ? <button className="btn danger" onClick={() => void recorder.stop()}>Stop</button>
          : <span className="row gap-2"><Spinner label="Writing your notes" /><span>{writingLabel(m.pending)}</span></span>}
      </footer>
    </div>
  )
}

function Past({ id, title }: { id: string; title: string }) {
  const { openBeside } = useApp()
  const [m, setM] = useState<Meeting | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setErr(null); api.meeting(id).then(setM).catch((e) => setErr(errText(e))) }, [id])
  const regenerate = async () => {
    setBusy(true); setErr(null)
    try { await api.meetingSummarize(id); setM(await api.meeting(id)) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mt-page">
      <header className="mt-head"><h2 className="truncate">{m?.title ?? title}</h2>{m && <span className="mt-chip">{m.state === 'ended' ? 'Ended' : m.state === 'failed' ? 'Failed' : m.state === 'processing' ? 'Writing notes…' : 'Recording elsewhere'}</span>}</header>
      {err && <p className="error-text" role="alert">{err}</p>}
      {m?.error && <p className="error-text" role="alert">{m.error}</p>}
      <textarea className="mt-notes" aria-label="Meeting notes" readOnly value={m?.notes ?? ''} />
      <footer className="mt-foot">
        {m?.fileId && <button className="btn" onClick={() => openBeside({ type: 'file', id: m.fileId!, title: m.title, kind: 'md' }, m.agentId)}>Open notes</button>}
        {m && m.state !== 'recording' && <button className="btn" disabled={busy} aria-busy={busy} onClick={() => void regenerate()}>Regenerate</button>}
      </footer>
    </div>
  )
}
