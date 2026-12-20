import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { Banner } from '../../../ui'
import { quoteTerm } from './reviewComments'
import { TermView } from '../../coding/TermView'
import { clampDock, ensureShell } from './dock'
import { viewApi } from './viewApi'

const noop = () => {}

/** The ⌘J terminal: an owner shell in the session's folder, docked under the tab. Stays mounted (hidden) while closed so the socket and scrollback survive a toggle. */
export function DockTerm({ sessionId, open, height, onHeight, onCommit }: { sessionId: string; open: boolean; height: number; onHeight: (h: number) => void; onCommit: (h: number) => void }) {
  const [sid, setSid] = useState<string>()
  const [err, setErr] = useState<string | null>(null)
  const [started, setStarted] = useState(open)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) setStarted(true) }, [open])
  useEffect(() => { if (!started) return; let dead = false; ensureShell(sessionId).then((id) => { if (!dead) setSid(id) }, (e) => { if (!dead) setErr(errText(e)) }); return () => { dead = true } }, [started, sessionId])
  useEffect(() => { if (open && sid) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.xterm-helper-textarea')?.focus()) }, [open, sid])
  const load = useCallback((after: number) => viewApi.shellTerm(sessionId, sid!, after), [sessionId, sid])
  const sock = useCallback(() => viewApi.shellSocket(sessionId, sid!), [sessionId, sid])
  const drag = (e: React.PointerEvent) => {
    e.preventDefault()
    const frame = box.current?.parentElement
    const y0 = e.clientY, h0 = height, avail = frame?.clientHeight ?? 800
    let h = h0
    const move = (m: PointerEvent) => { h = clampDock(h0 + (y0 - m.clientY), avail); onHeight(h) }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); onCommit(h) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  return (
    <div ref={box} className="ct-dock" data-testid="ct-dock" hidden={!open} style={{ height }}>
      <div className="ct-dock-grip" role="separator" aria-orientation="horizontal" aria-label="Resize the terminal" data-testid="ct-dock-grip" onPointerDown={drag} />
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {sid && <div className="tv-pane" data-testid="ct-dock-term"><TermView key={sid} load={load} open={sock} onData={noop} onResize={noop} surface onQuote={quoteTerm(sessionId)} /></div>}
    </div>
  )
}
