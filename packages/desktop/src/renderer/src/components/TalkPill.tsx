import { useEffect, useRef, useState } from 'react'
import { useApp } from '../context'
import { fmtLatency } from '../lib/talk/latency'
import { pillLabel } from '../lib/talk/pill'
import { useTalk } from './TalkProvider'

/** Floating call pill beside the rail (the 72 px rail cannot hold the label): Bot, elapsed time, live mic level, End. */
export function TalkPill() {
  const { active, agentId, startedAt, level, latency, end } = useTalk()
  const { agents, advancedMode } = useApp()
  const [now, setNow] = useState(Date.now())
  const bar = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    let raf = 0, smooth = 0
    const loop = () => {
      smooth = Math.max(level.current, smooth * 0.85)
      bar.current?.style.setProperty('--lvl', String(Math.min(1, smooth * 8)))
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => { clearInterval(t); cancelAnimationFrame(raf) }
  }, [active, level])
  if (!active) return null
  const name = agents.find((a) => a.id === agentId)?.name ?? 'your Bot'
  return (
    <div className="talk-pill" role="status" aria-live="off">
      <span className="talk-dot" aria-hidden="true" />
      <span className="talk-label">{pillLabel(name, now - startedAt)}</span>
      <span className="talk-level" ref={bar} aria-hidden="true"><i /></span>
      {advancedMode && latency && <span className="talk-lat hint" title="From the end of your speech to the transcript, the first word from the Bot, and the first sound">{fmtLatency(latency)}</span>}
      <button className="btn sm danger" onClick={() => end('owner')} aria-label="End the call">End</button>
    </div>
  )
}
