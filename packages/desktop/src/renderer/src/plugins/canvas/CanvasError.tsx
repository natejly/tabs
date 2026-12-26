import { useAppOptional } from '../../context'
import { askToFix } from '../../lib/canvasCompose'
import { Icon } from '../../components/icons'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The page on screen reported an error: its first line, and a way to hand it to the Bot. */
export function CanvasError({ id, version, error }: { id: string; version: number; error: string }) {
  const app = useAppOptional()
  const first = error.split('\n')[0]!
  return (
    <div className="canvas-error" role="status">
      <Icon name="warn" size={13} />
      <span className="truncate grow" title={first}>{first}</span>
      <Button size="sm" onClick={() => void askToFix(app, id, version, error)}>{t('Ask Bot to fix')}</Button>
    </div>
  )
}
