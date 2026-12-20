import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getSessions, subscribe, type DockSession } from '../lib/dock'
import { Tip, useNow, Button } from '../ui'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'

/** The live sessions plugins have registered (lib/dock.ts). */
export const useDock = (): readonly DockSession[] => useSyncExternalStore(subscribe, getSessions)

const statusOf = (s: DockSession, now: number) => (typeof s.status === 'function' ? s.status(now) : s.status)

/** Floating right-edge stack: one icon per live plugin session; a click opens its popover with status, controls and the plugin's settings. */
export function Dock() {
  const sessions = useDock()
  const [openId, setOpenId] = useState<string | null>(null)
  const [anchor, setAnchor] = useState({ right: 0, y: 0 })
  const anchorEl = useRef<HTMLElement | null>(null) // Tip owns each button's ref, so remember the clicked one here
  const open = sessions.find((s) => s.id === openId)
  const now = useNow(1000, sessions.length > 0)
  const close = useCallback((refocus: boolean) => {
    if (refocus) anchorEl.current?.focus()
    setOpenId(null)
  }, [])
  // A cleared session must not leave its id behind: the next session with the same id (e.g. 'talk') would pop open by itself.
  useEffect(() => { if (openId && !open) setOpenId(null) }, [openId, open])
  if (!sessions.length) return null
  const toggle = (s: DockSession, el: HTMLElement) => {
    if (openId === s.id) return close(true)
    anchorEl.current = el
    const r = el.getBoundingClientRect()
    setAnchor({ right: window.innerWidth - r.left + 8, y: r.top })
    setOpenId(s.id)
  }
  return (
    <>
      <nav className="dock" aria-label={t('Live sessions')}>
        {sessions.map((s) => (
          <Tip key={s.id} label={s.label} side="top">
            <button
              className="dock-btn" aria-label={`${s.label}: ${statusOf(s, now)}`} aria-haspopup="dialog" aria-expanded={openId === s.id}
              onClick={(e) => toggle(s, e.currentTarget)}>
              <Icon name={s.icon} size={18} />
              <span className={`dock-dot ${s.tone ?? 'live'}`} aria-hidden="true" />
            </button>
          </Tip>
        ))}
      </nav>
      {open && <DockPop key={open.id} s={open} now={now} anchor={anchor} onClose={close} />}
    </>
  )
}

function DockPop({ s, now, anchor, onClose }: { s: DockSession; now: number; anchor: { right: number; y: number }; onClose(refocus: boolean): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(anchor.y)
  // Keep the popover on screen; re-clamp when its content grows (Settings opening) or the window resizes.
  const [grow, setGrow] = useState(0)
  useLayoutEffect(() => {
    const h = ref.current!.getBoundingClientRect().height
    setTop(Math.max(8, Math.min(anchor.y, window.innerHeight - h - 8)))
  }, [anchor.y, grow])
  useEffect(() => {
    const on = () => setGrow((n) => n + 1)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  useEffect(() => { ref.current!.querySelector<HTMLElement>('.dock-close')?.focus() }, [])
  useEffect(() => {
    // The dock's own buttons toggle on click, so a mousedown on them is not "outside".
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !(t as Element).closest?.('.dock')) onClose(false) }
    window.addEventListener('mousedown', down)
    return () => window.removeEventListener('mousedown', down)
  }, [onClose])
  const Detail = s.Detail, Settings = s.Settings
  return (
    <div ref={ref} className="dock-pop g-surface" role="dialog" aria-label={s.label} style={{ right: anchor.right, top }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(true) } }}
      onBlur={(e) => { const t = e.relatedTarget as Element | null; if (t && !ref.current?.contains(t) && !t.closest('.dock')) onClose(false) }}>
      <div className="dock-head">
        <Icon name={s.icon} size={18} />
        <div className="dock-title">
          <b>{s.label}</b>
          <span className="hint" role="status" aria-live="off">{statusOf(s, now)}</span>
        </div>
        <Button aria-label={t('Close')} onClick={() => onClose(true)} variant="ghost" size="sm" className="icon dock-close"><Icon name="x" size={14} /></Button>
      </div>
      {Detail && <Detail />}
      {s.controls.length > 0 && (
        <div className="row gap wrap">
          {s.controls.map((c) => (
            <Button key={c.id} aria-pressed={c.pressed} onClick={c.run} size="sm" variant={c.danger ? 'danger' : undefined}>
              {c.icon && <Icon name={c.icon} size={14} />}{c.label}
            </Button>
          ))}
        </div>
      )}
      {Settings && (
        <details className="dock-settings" onToggle={() => setGrow((n) => n + 1)}>
          <summary>{t('Settings')}</summary>
          <div className="dock-settings-body"><Settings /></div>
        </details>
      )}
    </div>
  )
}
