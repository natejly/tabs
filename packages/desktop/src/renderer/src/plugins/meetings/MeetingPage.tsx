import type { Meeting, MeetingNotesView, MeetingSegment, MeetingSpeaker } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import type { PanelItem } from '../../lib/panel'
import { useRecorder } from './hooks'
import { LiveMeeting } from './LiveMeeting'
import { NotesView } from './NotesView'
import { Expanded, More, Transcript } from './parts'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The meeting in the side viewer: the live screen while recording, then the notes view; "Back to the transcript" shows rough notes and transcript. */
export function MeetingPage({ item }: { item: PanelItem }) {
  const r = useRecorder()
  const live = r.meeting?.id === item.id && r.phase !== 'idle'
  return live ? <LiveMeeting /> : <Past id={item.id} title={item.title} />
}

function Past({ id, title }: { id: string; title: string }) {
  const { openBeside } = useApp()
  const [m, setM] = useState<Meeting | null>(null)
  const [segments, setSegments] = useState<MeetingSegment[]>([])
  const [speakers, setSpeakers] = useState<MeetingSpeaker[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [expanding, setExpanding] = useState(false)
  const [view, setView] = useState<MeetingNotesView | null>(null)
  const [transcript, setTranscript] = useState(false)
  const loadSpeakers = () => { api.meetingSpeakers(id).then(setSpeakers).catch(() => {}) }
  useEffect(() => {
    setErr(null)
    api.meeting(id).then(setM).catch((e) => setErr(errText(e)))
    api.meetingSegments(id).then(setSegments).catch(() => {})
    setView(null); setTranscript(false)
    api.meetingNotesView(id).then(setView).catch(() => {}) // 409 until the notes exist: the transcript layout shows meanwhile
    loadSpeakers()
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  const regenerate = async () => {
    setBusy(true); setErr(null)
    try { await api.meetingSummarize(id); setM(await api.meeting(id)); setView(await api.meetingNotesView(id).catch(() => null)) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const expand = async () => {
    setExpanding(true); setErr(null)
    try { const { markdown } = await api.meetingExpand(id); setM((x) => (x ? { ...x, expanded: markdown } : x)) } catch (e) { setErr(errText(e)) } finally { setExpanding(false) }
  }
  if (m && view && m.state === 'ended' && !transcript) return <NotesView m={m} view={view} onBack={() => setTranscript(true)} />
  return (
    <div className="mt-page">
      <header className="mt-head"><h2 className="truncate">{m?.title ?? title}</h2>{m && <span className="mt-chip">{m.state === 'ended' ? t('Ended') : m.state === 'failed' ? t('Failed') : m.state === 'processing' ? t('Writing notes…') : t('Recording elsewhere')}</span>}</header>
      {err && <p className="error-text" role="alert">{err}</p>}
      {m?.error && <p className="error-text" role="alert">{errText(m.error)}</p>}
      <div className="mt-cols">
        <div className="mt-col">
          <textarea className="mt-notes" aria-label={t('Meeting notes')} readOnly value={m?.notes ?? ''} />
          <Expanded text={m?.expanded ?? ''} busy={expanding} />
        </div>
        <div className="mt-col">
          <Transcript meetingId={id} segments={segments} speakers={speakers} onRenamed={loadSpeakers} />
        </div>
      </div>
      <footer className="mt-foot">
        {view && <Button onClick={() => setTranscript(false)}>{t('Notes view')}</Button>}
        {m?.fileId && <Button onClick={() => openBeside({ type: 'file', id: m.fileId!, title: `${m.title}.md`, kind: 'md' }, m.agentId)}>{t('Open notes')}</Button>}
        {m && m.state !== 'recording' && <More>
          <Button type="button" role="menuitem" disabled={expanding} onClick={() => void expand()} size="sm">{t('Expand')}</Button>
          <Button type="button" role="menuitem" disabled={busy} loading={busy} onClick={() => void regenerate()} size="sm">{t('Regenerate')}</Button>
        </More>}
      </footer>
    </div>
  )
}
