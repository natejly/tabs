import type { AppRow, Meeting, MeetingSetup } from '@grokbot/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { clientPlatform } from '../../lib/meetings/captureSlot'
import { recorder } from '../../lib/meetings/recorder'
import { Banner } from '../../ui'
import { LiveStatus } from '../meetings/LiveStatus'
import { useRecorder } from '../meetings/hooks'
import { MeetingsSettings } from '../meetings/MeetingsSettings'

const STATE: Record<Meeting['state'], string> = { recording: 'Recording', processing: 'Writing notes…', ended: 'Ended', failed: 'Failed' }

export function MeetingsView(_: { plugin: AppRow }) {
  const { openBeside, navigate } = useApp()
  const r = useRecorder()
  const [setup, setSetup] = useState<MeetingSetup | null>(null)
  const [rows, setRows] = useState<Meeting[] | null>(null)
  const load = useCallback(() => { api.meetings().then(setRows).catch(() => setRows((x) => x ?? [])) }, [])
  useEffect(() => { api.meetingsSetup(clientPlatform()).then(setSetup).catch(() => setSetup(null)) }, [])
  useEffect(() => { if (r.phase === 'idle') load() }, [r.phase, load])
  const live = r.phase === 'recording' || r.phase === 'processing'
  return (
    <>
      <section className="sec" aria-label="Meetings">
        <div className="row gap"><h2 className="sec-title grow">Meetings</h2>
          {live ? <LiveStatus /> : <button className="btn primary" onClick={() => recorder.openDialog({ title: '' })}>Start meeting</button>}
        </div>
        {setup && !setup.transcriber.ready && (
          <Banner kind="warn">{setup.transcriber.hint} <button className="btn sm" onClick={() => navigate('settings')}>Open Settings</button></Banner>
        )}
        {rows && rows.length === 0 && <p className="hint">No meetings yet.</p>}
        {rows && rows.length > 0 && (
          <ul className="list">{rows.map((m) => (
            <li key={m.id} className="row gap" style={{ cursor: 'pointer' }} onClick={() => openBeside({ type: 'meeting', id: m.id, title: m.title }, m.agentId)}>
              <strong className="grow truncate">{m.title}</strong>
              <span className="hint">{new Date(m.startedAt).toLocaleDateString()}</span>
              <span className="badge">{STATE[m.state]}</span>
              {m.fileId && <button className="btn sm" onClick={(e) => { e.stopPropagation(); openBeside({ type: 'file', id: m.fileId!, title: m.title, kind: 'md' }, m.agentId) }}>Open notes</button>}
            </li>
          ))}</ul>
        )}
      </section>
      <MeetingsSettings />
    </>
  )
}
