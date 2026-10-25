import { useEffect, type ReactNode } from 'react'
import { Icon } from './icons'

/** Distraction-free overlay over a still-mounted picker: X top-left, Esc (capture) closes, except inside an editor or field, where the first Esc is theirs. The picker keeps its scroll, folders and selection. */
export function FullView({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as Element | null)?.closest?.('.cm-editor, textarea, input')) { e.preventDefault(); e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="fullview" role="dialog" aria-modal="true" aria-label="Viewer">
      <div className="fullview-bar"><button type="button" className="btn sm ghost icon" aria-label="Close" onClick={onClose} autoFocus><Icon name="x" size={16} /></button></div>
      {children}
    </div>
  )
}
