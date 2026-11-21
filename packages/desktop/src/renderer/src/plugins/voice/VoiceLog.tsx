import type { VoiceOverlayState } from '@boathouse/protocol'
import { useLayoutEffect, useRef } from 'react'
import { nearBottom } from '../../lib/talk/scroll'

/** The voice thread. Follows the newest line unless the reader has scrolled up. */
export function VoiceLog({ lines }: { lines: VoiceOverlayState['lines'] }) {
  const ref = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const onScroll = () => {
    const el = ref.current
    if (el) stick.current = nearBottom(el)
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [lines])
  return (
    <div className="vover-log" ref={ref} onScroll={onScroll} role="log" aria-live="polite">
      {lines.map((l) => l.who === 'status'
        ? <p key={l.id} className="vover-status hint">{l.text}</p>
        : <div key={l.id} className={l.who === 'user' ? 'vover-user' : 'vover-bot'}><span className={l.who === 'user' ? 'bubble user' : 'bubble'}>{l.text}</span></div>)}
    </div>
  )
}
