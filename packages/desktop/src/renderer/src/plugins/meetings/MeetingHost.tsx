import type { UpcomingMeeting } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { stageDispatch, stageGet } from '../../lib/stage'
import { tabKey } from '../../lib/panel'
import { emit, on as bus_on } from '../../lib/bus'
import { isMock } from '../../lib/mock'
import { MOCK_MEETING, MOCK_SEGMENTS } from './lib/mock'
import { prefs } from './lib/prefs'
import { recorder, setOverlayVisible } from './lib/recorder'
import { bannerText, pollUpcoming, POLL_MS } from './lib/upcoming'
import { Banner, Button } from '../../ui'
import { useRecorder } from './hooks'
import { StartMeetingDialog } from './StartMeetingDialog'
import { t, t as tl } from '../../../../shared/i18n'

const dismissed = new Set<string>() // for this app session; dismissing starts nothing

/** Mounted once in the shell: gives the recorder its pane hooks, polls the calendar suggestion, shows the Start dialog. */
export function MeetingHost() {
  const { openBeside, agents } = useApp()
  const r = useRecorder()
  const [pick, setPick] = useState<UpcomingMeeting | null>(null)
  const idle = r.phase === 'idle'

  useEffect(() => recorder.attach({
    openBeside,
    closeTab: (key) => { for (const i of stageGet().items) if (i.item && tabKey(i.item) === key) stageDispatch({ t: 'close', id: i.id }) },
  }), [openBeside])

  // The assist overlay's visibility drives the recorder's fast chunking.
  useEffect(() => {
    const ov = window.desktop?.meetings?.overlay
    if (!ov) return
    void ov.isVisible().then(setOverlayVisible).catch(() => {})
    return ov.onVisible(setOverlayVisible)
  }, [])

  useEffect(() => () => { void recorder.stop() }, [])
  useEffect(() => window.desktop?.meetings?.onStop(() => void recorder.stop()), [])

  // A transcript link in any markdown: open the meeting, then seek once its page has mounted.
  // ponytail: fixed 300 ms wait for the page to mount; a pending-seek slot if it ever misses.
  useEffect(() => bus_on('meeting:open', (d) => {
    const { id, t } = d as { id: string; t: number }
    openBeside({ type: 'meeting', id, title: tl('Meeting') })
    setTimeout(() => emit('meeting:seek', { id, t }), 300)
  }), [openBeside])

  // Poll only while the app is open and nothing is recording.
  useEffect(() => {
    if (!idle || isMock()) { setPick(null); return }
    let live = true
    const tick = () => { pollUpcoming({ suggest: prefs.suggest, fetch: api.meetingsUpcoming, now: Date.now, dismissed }).then((m) => live && setPick(m)).catch(() => live && setPick(null)) }
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => { live = false; clearInterval(t) }
  }, [idle])

  // e2e only (the fixture sets this marker): lets a spec start a meeting without the dialog's device pickers.
  useEffect(() => {
    try { if (localStorage.getItem('__e2e_test')) (window as unknown as { __recorder?: unknown }).__recorder = recorder } catch { /* no storage */ }
  }, [])

  // #mock only: canned states for screenshots.
  useEffect(() => {
    if (!isMock()) return
    const main = agents.find((a) => a.isMain) ?? agents[0]
    ;(window as unknown as { __meetings?: unknown }).__meetings = {
      dialog: () => recorder.openDialog({ agentId: main?.id, title: t('Weekly sync') }),
      close: () => recorder.closeDialog(),
      recording: () => {
        recorder._dev({ phase: 'recording', meeting: { ...MOCK_MEETING, agentId: main?.id ?? '' }, localStart: MOCK_MEETING.startedAt, notes: MOCK_MEETING.notes, segments: MOCK_SEGMENTS, hasThem: true, dialog: null })
        openBeside({ type: 'meeting', id: MOCK_MEETING.id, title: MOCK_MEETING.title }, main?.id)
      },
      micOnly: () => recorder._dev({ meeting: { ...MOCK_MEETING, agentId: main?.id ?? '', tracks: { me: true, them: 'none' } }, hasThem: false }),
    }
  }, [agents, openBeside])

  return (
    <>
      {pick && idle && !r.dialog && (
        <Banner onDismiss={() => { dismissed.add(pick.id); setPick(null) }}>
          {bannerText(pick, Date.now())}{' '}
          <Button onClick={() => { dismissed.add(pick.id); setPick(null); recorder.openDialog({ title: pick.title, calendarEventId: pick.id, attendees: pick.attendees }) }} variant="primary" size="sm">{t('Take notes')}</Button>
        </Banner>
      )}
      {r.dialog && <StartMeetingDialog init={r.dialog} />}
    </>
  )
}
