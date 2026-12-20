import { useEffect, type ReactNode } from 'react'
import { t } from '../../../shared/i18n'

/** Overlay that fills the window over a still-mounted page. It has no bar of its own: the viewer inside wears the one header. Esc calls `onEscape` (exit expand, or close). */
export function FullView({ onEscape, children }: { onEscape?: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as Element | null)?.closest?.('.cm-editor, textarea, input, [role="menu"]')) { e.preventDefault(); e.stopPropagation(); onEscape?.() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onEscape])
  return <div className="fullview" role="dialog" aria-modal="true" aria-label={t('Viewer')}>{children}</div>
}
