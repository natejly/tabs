import { useRef, useState } from 'react'
import { Button, Popover } from '../ui'
import { Favicon } from './Favicon'
import { hostOf, pageCharsText, type PageContext } from '../lib/pageContext'
import { pickedLine } from '../../../shared/pickElement'
import { annotationLine } from '../../../shared/annotate'
import { t } from '../../../shared/i18n'

/** The compact "Page attached" chip: icon, label, site, and an optional x. One look for the composer (a button that opens its options) and the sent bubble (a link back to the page). */
export function PageChip({ url, onClick, onRemove, expanded, title }: { url: string; onClick?: () => void; onRemove?: () => void; expanded?: boolean; title?: string }) {
  const host = hostOf(url)
  return (
    <span className="page-chip">
      <Button variant="ghost" className="page-chip-main" title={title ?? url} aria-haspopup={onRemove ? 'dialog' : undefined} aria-expanded={onRemove ? !!expanded : undefined} onClick={onClick}>
        <Favicon url={url} size={14} />
        <span className="page-chip-label">{t('Page attached')}</span>
        {host && <span className="page-chip-host truncate">{host}</span>}
      </Button>
      {onRemove && <Button variant="ghost" size="sm" icon="x" className="page-chip-x" aria-label={t('Remove page context')} onClick={onRemove} />}
    </span>
  )
}

/** The chip in the composer. Clicking it opens a small popover: the page's title and the "Include page text" switch (default on) with its size. */
export function ComposerPageChip({ ctx, onChange, onRemove }: { ctx: PageContext; onChange(c: PageContext): void; onRemove(): void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  return (
    <span className={`page-chip-wrap${ctx.element || ctx.annotation ? ' has-el' : ''}`} ref={box} role="status">
      <PageChip url={ctx.url} expanded={open} onClick={() => setOpen((v) => !v)} onRemove={onRemove} title={ctx.title || ctx.url} />
      {ctx.element && (
        <span className="page-chip-el" title={ctx.element.selector}>
          <span className="page-chip-el-t truncate">{pickedLine(ctx.element)}</span>
          <Button variant="ghost" size="sm" icon="x" className="page-chip-x" aria-label={t('Remove element')} onClick={() => onChange({ ...ctx, element: undefined })} />
        </span>
      )}
      {ctx.annotation && annotationLine(ctx.annotation) && (
        <span className="page-chip-el" title={ctx.annotation.note}>
          <span className="page-chip-el-t truncate">{annotationLine(ctx.annotation)}</span>
          <Button variant="ghost" size="sm" icon="x" className="page-chip-x" aria-label={t('Remove annotation')} onClick={() => onChange({ ...ctx, annotation: undefined })} />
        </span>
      )}
      {open && (
        <Popover anchor={box} onClose={() => setOpen(false)} side="top" align="start" offset={6} role="dialog" label={t('Attached page')} className="page-chip-card">
          <div className="page-chip-title" title={ctx.url}>{ctx.title || t('Untitled')}</div>
          {ctx.text
            ? <label className="check page-text-toggle"><input type="checkbox" checked={ctx.include !== false} onChange={(e) => onChange({ ...ctx, include: e.target.checked })} /><span>{t('Include page text')}</span><span className="hint tnum">{pageCharsText(ctx)}</span></label>
            : <div className="hint">{ctx.note || t('Only the address is attached.')}</div>}
          {ctx.selection && <div className="hint">{t('Your selection is included.')}</div>}
        </Popover>
      )}
    </span>
  )
}
