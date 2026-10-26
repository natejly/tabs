import { useEffect, type ReactNode } from 'react'
import { Icon } from './icons'

/** Distraction-free overlay over a still-mounted picker. Back arrow (←) at top-left returns to the list; Esc triggers it. X at top-right navigates away (e.g. to the library page). */
export function FullView({ onBack, onClose, actions, children }: { onBack?: () => void; onClose?: () => void; /** Shown in the bar before the close button (e.g. the file menu). */ actions?: ReactNode; children: ReactNode }) {
  const escape = onBack ?? onClose
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as Element | null)?.closest?.('.cm-editor, textarea, input')) { e.preventDefault(); e.stopPropagation(); escape?.() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [escape])
  return (
    <div className="fullview" role="dialog" aria-modal="true" aria-label="Viewer">
      <div className="fullview-bar">
        {onBack && <button type="button" className="btn sm ghost icon" aria-label="Back" onClick={onBack} autoFocus><span style={{ display: 'flex', transform: 'rotate(180deg)' }}><Icon name="chevron" size={16} /></span></button>}
        <span className="spacer" />
        {actions}
        {onClose && <button type="button" className="btn sm ghost icon" aria-label="Close" onClick={onClose}><Icon name="x" size={16} /></button>}
      </div>
      {children}
    </div>
  )
}
