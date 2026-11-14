import { useEffect, useRef, useState } from 'react'
import { Favicon } from './Favicon'
import { Icon } from './icons'
import { hostOf, pageCharsText, type PageContext } from '../lib/pageContext'

/** The compact "Browser tab attached" chip: icon, label, site, and an optional x. One look for the composer (a button that opens its options) and the sent bubble (a link back to the page). */
export function PageChip({ url, onClick, onRemove, expanded, title }: { url: string; onClick?: () => void; onRemove?: () => void; expanded?: boolean; title?: string }) {
  const host = hostOf(url)
  return (
    <span className="page-chip">
      <button type="button" className="page-chip-main" title={title ?? url} aria-haspopup={onRemove ? 'dialog' : undefined} aria-expanded={onRemove ? !!expanded : undefined} onClick={onClick}>
        <Favicon url={url} size={14} />
        <span className="page-chip-label">Browser tab attached</span>
        {host && <span className="page-chip-host truncate">{host}</span>}
      </button>
      {onRemove && <button type="button" className="page-chip-x" aria-label="Remove page context" onClick={onRemove}><Icon name="x" size={10} /></button>}
    </span>
  )
}

/** The chip in the composer. Clicking it opens a small popover: the page's title and the "Include page text" switch (default on) with its size. */
export function ComposerPageChip({ ctx, onChange, onRemove }: { ctx: PageContext; onChange(c: PageContext): void; onRemove(): void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true) }
  }, [open])
  return (
    <span className="page-chip-wrap" ref={box} role="status">
      <PageChip url={ctx.url} expanded={open} onClick={() => setOpen((v) => !v)} onRemove={onRemove} title={ctx.title || ctx.url} />
      {open && (
        <div className="page-chip-pop" role="dialog" aria-label="Attached page">
          <div className="page-chip-title" title={ctx.url}>{ctx.title || 'Untitled'}</div>
          {ctx.text
            ? <label className="check page-text-toggle"><input type="checkbox" checked={ctx.include !== false} onChange={(e) => onChange({ ...ctx, include: e.target.checked })} /><span>Include page text</span><span className="hint tnum">{pageCharsText(ctx)}</span></label>
            : <div className="hint">{ctx.note || 'Only the address is attached.'}</div>}
          {ctx.selection && <div className="hint">Your selection is included.</div>}
        </div>
      )}
    </span>
  )
}
