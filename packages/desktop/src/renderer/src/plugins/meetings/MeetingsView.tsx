import { SETTINGS_PATHS } from '@boathouse/protocol'
import { BriefingsView } from '../briefings/BriefingsView'
import type { AppRow, Meeting, MeetingSetup } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { useDesktopPlugins } from '../../lib/useDesktopPlugins'
import { clientPlatform } from './lib/captureSlot'
import { recorder } from './lib/recorder'
import { ErrorBanner, Sec } from '../../pages/common'
import { Banner, Button } from '../../ui'
import { LiveStatus } from './LiveStatus'
import { useRecorder } from './hooks'
import { MeetingsSettings } from './MeetingsSettings'
import { t, localeTag } from '../../../../shared/i18n'
import { dayText } from '../../lib/timeFormat'

const STATE: Record<Meeting['state'], string> = { recording: 'Recording', processing: 'Writing notes…', ended: 'Ended', failed: 'Failed' }

export function MeetingsView({ plugin }: { plugin: AppRow }) {
  const { openBeside, navigate } = useApp()
  const on = plugin.enabledGlobally && useDesktopPlugins().enabled.includes('meetings')
  const r = useRecorder()
  const [setup, setSetup] = useState<MeetingSetup | null>(null)
  const [rows, setRows] = useState<Meeting[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { api.meetings().then((r) => { setRows(r); setErr(null) }).catch(setErr) }, [])
  useEffect(() => { if (on) api.meetingsSetup(clientPlatform()).then(setSetup).catch(() => setSetup(null)) }, [on])
  useEffect(() => { if (on && r.phase === 'idle') load() }, [on, r.phase, load])
  if (!on) return null
  const live = r.phase === 'recording' || r.phase === 'processing'
  return (
    <>
      <Sec title={t('Meetings')} actions={live ? <LiveStatus /> : <Button onClick={() => recorder.openDialog({ title: '' })} variant="primary">{t('Start meeting')}</Button>}>
        <ErrorBanner error={err} onRetry={load} />
        {setup && !setup.transcriber.ready && !setup.transcriber.hint?.includes(SETTINGS_PATHS.meetings) && ( // "Install it in Settings > Connections > Meetings" is this page: Install is below
          <Banner kind="warn">{setup.transcriber.hint} <Button onClick={() => navigate('settings')} size="sm">{t('Open Settings')}</Button></Banner>
        )}
        {rows && rows.length === 0 && <p className="hint">{t('No meetings yet.')}</p>}
        {rows && rows.length > 0 && (
          <ul className="list">{rows.map((m) => (
            <li key={m.id}>
              <button type="button" className="li-btn" onClick={() => (m.fileId ? openBeside({ type: 'file', id: m.fileId, title: `${m.title}.md`, kind: 'md' }, m.agentId) : openBeside({ type: 'meeting', id: m.id, title: m.title }, m.agentId))}>
                <strong className="grow truncate">{m.title}</strong>
                <span className="hint">{dayText(m.startedAt)}</span>
                <span className="badge">{STATE[m.state]}</span>
              </button>
            </li>
          ))}</ul>
        )}
      </Sec>
      <MeetingsSettings />
      <BriefingsView />
    </>
  )
}
MeetingsView.showWhenNotReady = true
