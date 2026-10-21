import { useApp } from '../../context'
import { pillLabel, clock } from '../../lib/meetings/text'
import { Tip, useNow } from '../../ui'
import { useRecorder } from './hooks'

/** Red recording indicator pinned in the rail on every page. Click opens the live meeting page. */
export function MeetingPill() {
  const r = useRecorder()
  const { openBeside } = useApp()
  const on = r.phase === 'recording' || r.phase === 'processing'
  const now = useNow(1000, on)
  if (!on || !r.meeting) return null
  const label = r.phase === 'processing' ? 'Writing your notes…' : pillLabel(now - r.localStart, r.hasThem)
  return (
    <Tip label={label} side="right">
      <button className="mt-pill" aria-label={label} onClick={() => openBeside({ type: 'meeting', id: r.meeting!.id, title: r.meeting!.title }, r.meeting!.agentId)}>
        <span className="mt-top"><span className="mt-dot" aria-hidden="true" /><span className="mt-time tnum">{r.phase === 'processing' ? '…' : clock(now - r.localStart)}</span></span>
        <span className="mt-who">{r.hasThem ? 'Me + Them' : 'Me'}</span>
      </button>
    </Tip>
  )
}
