import { useApp } from '../../context'
import { recorder } from '../../lib/meetings/recorder'
import { pillLabel, writingLabel } from '../../lib/meetings/text'
import { useNow } from '../../ui'
import { useRecorder } from './hooks'

/** Live label with Open and Stop while a meeting records or its notes are being written; null otherwise. */
export function LiveStatus() {
  const r = useRecorder()
  const { openBeside } = useApp()
  const recording = r.phase === 'recording'
  const now = useNow(1000, recording)
  const m = r.meeting
  if (!m || (!recording && r.phase !== 'processing')) return null
  return (
    <span className="row gap wrap">
      <span className="mt-dot" aria-hidden="true" />
      <span role="status">{recording ? pillLabel(now - r.localStart, r.hasThem) : writingLabel(m.pending)}</span>
      <button className="btn sm" onClick={() => openBeside({ type: 'meeting', id: m.id, title: m.title }, m.agentId)}>Open</button>
      {recording && <button className="btn sm danger" onClick={() => void recorder.stop()}>Stop</button>}
    </span>
  )
}
