import { t } from '../../../shared/i18n'
import { Button } from '../ui'

/** The ⋯ menu's zoom line, as Chrome's: −, the percent (click: 100%), +. The buttons are menu items, so the arrow keys reach them and the menu stays open while they are pressed. */
export function ZoomRow({ percent, by }: { percent: number; by(op: 'in' | 'out' | 'reset'): void }) {
  return (
    <div className="wtb-zoomrow">
      <span className="wtb-zoomrow-t">{t('Zoom')}</span>
      <Button variant="ghost" icon="minus" role="menuitem" tabIndex={-1} aria-label={t('Zoom out')} onClick={() => by('out')} />
      <Button variant="ghost" role="menuitem" tabIndex={-1} className="wtb-zoomrow-n" aria-label={t('Actual size')} onClick={() => by('reset')}>{percent}%</Button>
      <Button variant="ghost" icon="plus" role="menuitem" tabIndex={-1} aria-label={t('Zoom in')} onClick={() => by('in')} />
    </div>
  )
}
