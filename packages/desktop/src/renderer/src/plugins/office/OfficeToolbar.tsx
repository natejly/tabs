import type { ReactNode } from 'react'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

export interface OfficeZoom {
  /** 1 = 100%; the label always shows it (with `fit` on, the scale the room works out). */
  value: number
  onChange(v: number): void
  /** Fit-to-room is active. Omit `onFit` to hide the Fit button. */
  fit?: boolean
  onFit?(): void
  min?: number
  max?: number
  /** Default 0.1. */
  step?: number
}

/**
 * The one toolbar for the Office viewers (slides, pages, sheets): a band under the file header with the same slots in the same order, so
 * the three viewers look related and nothing jumps between them. Chrome only: it follows the theme; the slide, page or grid it controls stays white paper.
 *
 * Slots, left to right:
 *  - `left`: view-specific controls (slide-quality switch, Move up, sheet picker...).
 *  - `zoom`: one group, `- 100% +` (the label resets to 100%) and an optional Fit button (pressed while fit is on).
 *  - `indicator`: where you are ("3 / 12", "Page 2 of 5") with its own prev/next buttons if wanted.
 *  - `edit`: the Edit toggle and edit-only buttons.
 *  - `onOpenExternal` / `onDownload`: when given, icon buttons at the far right. The Office shell already puts "Open in default app" in the file
 *    header and Download in the file menu, so a viewer normally omits both; they exist for surfaces without that header.
 * Every slot is optional and renders nothing when absent. The band keeps a fixed 40px height.
 */
export interface OfficeToolbarProps {
  left?: ReactNode
  zoom?: OfficeZoom
  indicator?: ReactNode
  edit?: ReactNode
  onOpenExternal?(): void
  onDownload?(): void
  /** Names the toolbar for assistive tech. Default "Document tools". */
  label?: string
}

export function OfficeToolbar({ left, zoom, indicator, edit, onOpenExternal, onDownload, label = 'Document tools' }: OfficeToolbarProps) {
  const step = zoom?.step ?? 0.1, lo = zoom?.min ?? 0.25, hi = zoom?.max ?? 4
  const pct = zoom ? `${Math.round(zoom.value * 100)}%` : ''
  return (
    <div className="office-bar office-toolbar" role="toolbar" aria-label={label}>
      {left}
      <span className="grow" />
      {zoom && (
        <div className="office-zoom" role="group" aria-label={t('Zoom')}>
          <Button type="button" variant="ghost" size="sm" icon="minus" aria-label={t('Zoom out')} tip="Zoom out" disabled={zoom.value <= lo} onClick={() => zoom.onChange(Math.max(lo, +(zoom.value - step).toFixed(2)))} />
          <Button type="button" variant="ghost" size="sm" className="tnum office-zoom-pct" tip="Reset to 100%" onClick={() => zoom.onChange(1)}>{pct}</Button>
          <Button type="button" variant="ghost" size="sm" icon="plus" aria-label={t('Zoom in')} tip="Zoom in" disabled={zoom.value >= hi} onClick={() => zoom.onChange(Math.min(hi, +(zoom.value + step).toFixed(2)))} />
          {zoom.onFit && <Button type="button" variant={zoom.fit ? 'secondary' : 'ghost'} size="sm" aria-pressed={!!zoom.fit} onClick={zoom.onFit}>{t('Fit')}</Button>}
        </div>
      )}
      {indicator}
      {edit}
      {onOpenExternal && <Button type="button" variant="ghost" size="sm" icon="expand" aria-label={t('Open in default app')} tip="Open in default app" onClick={onOpenExternal} />}
      {onDownload && <Button type="button" variant="ghost" size="sm" icon="download" aria-label={t('Download')} tip="Download" onClick={onDownload} />}
    </div>
  )
}
