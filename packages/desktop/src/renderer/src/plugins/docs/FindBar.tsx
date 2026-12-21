import type { RefObject } from 'react'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** Find (and replace) bar of a document editor. Enter / Shift+Enter step, Esc closes; the owner of the state does the searching. */
export function FindBar({ q, onQ, rep = '', onRep, showRep = false, onShowRep, count, idx, onStep, onClose, onReplace, onReplaceAll, input }: {
  q: string; onQ(v: string): void
  /** Replace is optional: a read-only find (the chat) omits these. */
  rep?: string; onRep?(v: string): void
  showRep?: boolean; onShowRep?(v: boolean): void
  count: number; idx: number
  onStep(d: 1 | -1): void; onClose(): void; onReplace?(): void; onReplaceAll?(): void
  input: RefObject<HTMLInputElement>
}) {
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'Enter') { e.preventDefault(); if (e.target === input.current) onStep(e.shiftKey ? -1 : 1); else onReplace?.() }
    else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyG') { e.preventDefault(); onStep(e.shiftKey ? -1 : 1) }
  }
  return (
    <div className="find-bar" role="search" onKeyDown={key}>
      <div className="row gap">
        {onShowRep && <Button type="button" aria-expanded={showRep} aria-label={t('Show replace')} onClick={() => onShowRep(!showRep)} variant="ghost" size="sm">{showRep ? '▾' : '▸'}</Button>}
        <input ref={input} className="grow" value={q} placeholder={t('Find')} aria-label={t('Find')} onChange={(e) => onQ(e.target.value)} />
        <span className="hint tnum" aria-live="polite">{q ? (count ? `${idx + 1} / ${count}` : t('No matches')) : ''}</span>
        <Button type="button" disabled={!count} aria-label={t('Previous match')} onClick={() => onStep(-1)} variant="ghost" size="sm">{t('Prev')}</Button>
        <Button type="button" disabled={!count} aria-label={t('Next match')} onClick={() => onStep(1)} variant="ghost" size="sm">{t('Next')}</Button>
        <Button type="button" aria-label={t('Close find')} onClick={onClose} variant="ghost" size="sm">{t('Close')}</Button>
      </div>
      {showRep && onRep && (
        <div className="row gap">
          <input className="grow" value={rep} placeholder={t('Replace with')} aria-label={t('Replace with')} onChange={(e) => onRep(e.target.value)} />
          <Button type="button" disabled={!count} onClick={onReplace} size="sm">{t('Replace')}</Button>
          <Button type="button" disabled={!count} onClick={onReplaceAll} size="sm">{t('Replace all')}</Button>
        </div>
      )}
    </div>
  )
}
