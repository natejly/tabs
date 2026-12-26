import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { Banner } from '../../../ui'
import { clampDock, ensureShell, trackShell } from './dock'
import type { CodeSession } from '@boathouse/protocol'
import { t } from '../../../../../shared/i18n'

const Term = lazy(() => import('./Terminal'))

/** The ⌘J terminal: owner shells in the session's folder, docked under the tab. Stays mounted (hidden) while closed so the sockets and scrollback survive a toggle. */
export function DockTerm({ session, open, height, onHeight, onCommit, onClose }: { session: CodeSession; open: boolean; height: number; onHeight: (h: number) => void; onCommit: (h: number) => void; onClose: () => void }) {
  const sessionId = session.id
  const [sid, setSid] = useState<string>()
  const [err, setErr] = useState<string | null>(null)
  const [started, setStarted] = useState(open)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) setStarted(true) }, [open])
  useEffect(() => { if (!started) return; let dead = false; ensureShell(sessionId).then((id) => { if (!dead) setSid(id) }, (e) => { if (!dead) setErr(errText(e)) }); return () => { dead = true } }, [started, sessionId])
  useEffect(() => { if (open && sid) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.tm-cell[data-active] .xterm-helper-textarea')?.focus()) }, [open, sid])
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
      <div className="ct-dock-grip" role="separator" aria-orientation="horizontal" aria-label={t('Resize the terminal')} data-testid="ct-dock-grip" onPointerDown={drag} />
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {sid && (
        <div className="tv-pane" data-testid="ct-dock-term">
          <Suspense fallback={null}><Term session={session} dock={{ first: sid, onStarted: (x) => trackShell(sessionId, x), onEmpty: () => { setSid(undefined); setStarted(false); onClose() } }} /></Suspense>
        </div>
      )}
    </div>
  )
}
