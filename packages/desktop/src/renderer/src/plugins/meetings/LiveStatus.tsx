import { useApp } from '../../context'
import { recorder } from './lib/recorder'
import { pillLabel, writingLabel } from './lib/text'
import { useNow, Button } from '../../ui'
import { useRecorder } from './hooks'
import { t } from '../../../../shared/i18n'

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
      <Button type="button" role="status" onClick={() => openBeside({ type: 'meeting', id: m.id, title: m.title }, m.agentId)} variant="ghost" size="sm">{recording ? pillLabel(now - r.localStart, r.hasThem) : writingLabel(m.pending)}</Button>
      {recording && <Button onClick={() => void recorder.stop()} variant="danger" size="sm">{t('Stop')}</Button>}
    </span>
  )
}
