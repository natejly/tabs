import type { UpcomingMeeting } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { emit, on as bus_on } from '../../lib/bus'
import { isMock } from '../../lib/mock'
import { MOCK_MEETING, MOCK_SEGMENTS } from '../../lib/meetings/mock'
import { meetingsOn, prefs } from '../../lib/meetings/prefs'
import { recorder, setOverlayVisible } from '../../lib/meetings/recorder'
import { clearSession, registerSession, updateSession } from '../../lib/dock'
import { pillLabel, writingLabel } from '../../lib/meetings/text'
import { bannerText, pollUpcoming, POLL_MS } from '../../lib/meetings/upcoming'
import { Banner } from '../../ui'
import { useRecorder } from './hooks'
import { MeetingsSettings } from './MeetingsSettings'
import { StartMeetingDialog } from './StartMeetingDialog'

const dismissed = new Set<string>() // for this app session; dismissing starts nothing

/** Mounted once in the shell: gives the recorder its pane hooks, polls the calendar suggestion, shows the Start dialog. */
export function MeetingHost() {
  const { openBeside, panelDispatch, agents, settings } = useApp()
  const on = meetingsOn(settings)
  const r = useRecorder()
  const [pick, setPick] = useState<UpcomingMeeting | null>(null)
  const idle = r.phase === 'idle'

  useEffect(() => recorder.attach({
    openBeside,
    closeTab: (key) => { for (const a of agents) panelDispatch(a.id, { t: 'close', id: key }) },
  }), [openBeside, panelDispatch, agents])

  // The assist overlay's visibility drives the recorder's fast chunking and the dock toggle.
  const [overlayOn, setOverlayOn] = useState(false)
  useEffect(() => {
    const ov = window.desktop?.meetings?.overlay
    if (!ov) return
    void ov.isVisible().then((v) => { setOverlayOn(v); setOverlayVisible(v) }).catch(() => {})
    return ov.onVisible((v) => { setOverlayOn(v); setOverlayVisible(v) })
  }, [])

  // One dock session per live meeting. Registered when it starts, patched as phase/title change, cleared when it ends.
  const m = r.meeting, phase = r.phase
  const live = !!m && (phase === 'recording' || phase === 'processing')
  const sid = useRef<string | null>(null)
  useEffect(() => {
    if (!live || !m) return
    const id = `meetings:${m.id}`
    const rec = phase === 'recording'
    const patch = {
      label: m.title, tone: rec ? 'rec' as const : 'busy' as const,
      status: rec ? (now: number) => pillLabel(now - r.localStart, r.hasThem) : writingLabel(m.pending),
      controls: [
        { id: 'open', label: 'Open', run: () => openBeside({ type: 'meeting', id: m.id, title: m.title }, m.agentId) },
        ...(rec ? [{ id: 'assist', label: 'Assist', pressed: overlayOn, run: () => void window.desktop?.meetings?.overlay.toggle() }] : []),
        ...(rec ? [{ id: 'stop', label: 'Stop', danger: true, run: () => void recorder.stop() }] : []),
      ],
    }
    if (sid.current === id) updateSession(id, patch)
    else { sid.current = id; registerSession({ id, plugin: 'meetings', icon: 'mic', Settings: MeetingsSettings, ...patch }) }
  }, [live, m, phase, r.localStart, r.hasThem, openBeside, overlayOn])
  useEffect(() => {
    if (live || !sid.current) return
    clearSession(sid.current); sid.current = null
  }, [live])
  useEffect(() => () => { if (sid.current) clearSession(sid.current) }, [])

  // A transcript link in any markdown: open the meeting, then seek once its page has mounted.
  // ponytail: fixed 300 ms wait for the page to mount; a pending-seek slot if it ever misses.
  useEffect(() => bus_on('meeting:open', (d) => {
    const { id, t } = d as { id: string; t: number }
    openBeside({ type: 'meeting', id, title: 'Meeting' })
    setTimeout(() => emit('meeting:seek', { id, t }), 300)
  }), [openBeside])

  // Poll only while the app is open and nothing is recording.
  useEffect(() => {
    if (!on || !idle || isMock()) { setPick(null); return }
    let live = true
    const tick = () => { pollUpcoming({ suggest: prefs.suggest, fetch: api.meetingsUpcoming, now: Date.now, dismissed }).then((m) => live && setPick(m)).catch(() => live && setPick(null)) }
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => { live = false; clearInterval(t) }
  }, [on, idle])

  // #mock only: canned states for screenshots.
  useEffect(() => {
    if (!isMock()) return
    const main = agents.find((a) => a.isMain) ?? agents[0]
    ;(window as unknown as { __meetings?: unknown }).__meetings = {
      dialog: () => recorder.openDialog({ agentId: main?.id, title: 'Weekly sync' }),
      close: () => recorder.closeDialog(),
      recording: () => {
        recorder._dev({ phase: 'recording', meeting: { ...MOCK_MEETING, agentId: main?.id ?? '' }, localStart: MOCK_MEETING.startedAt, notes: MOCK_MEETING.notes, segments: MOCK_SEGMENTS, hasThem: true, dialog: null })
        openBeside({ type: 'meeting', id: MOCK_MEETING.id, title: MOCK_MEETING.title }, main?.id)
      },
      micOnly: () => recorder._dev({ meeting: { ...MOCK_MEETING, agentId: main?.id ?? '', tracks: { me: true, them: 'none' } }, hasThem: false }),
    }
  }, [agents, openBeside])

  if (!on) return null
  return (
    <>
      {pick && idle && !r.dialog && (
        <Banner onDismiss={() => { dismissed.add(pick.id); setPick(null) }}>
          {bannerText(pick, Date.now())}{' '}
          <button className="btn sm primary" onClick={() => { dismissed.add(pick.id); setPick(null); recorder.openDialog({ title: pick.title, calendarEventId: pick.id, attendees: pick.attendees }) }}>Take notes</button>
        </Banner>
      )}
      {r.dialog && <StartMeetingDialog init={r.dialog} />}
    </>
  )
}
