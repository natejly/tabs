import { Button, Dialog } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The first step of "Add a custom server": Bots and coding sessions keep separate server lists, each with its own add dialog and approval. */
export function AddCustomServer({ onBots, onCoding, onClose }: { onBots(): void; onCoding(): void; onClose(): void }) {
  return (
    <Dialog title={t('Add a custom server')} size="sm" onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>}>
      <div className="stack gap">
        <span>{t('For:')}</span>
        <div className="row gap wrap">
          <Button onClick={onBots}>{t('Bots')}</Button>
          <Button onClick={onCoding}>{t('Coding sessions')}</Button>
        </div>
        <p className="hint">{t('For developers: connect an MCP server.')}</p>
      </div>
    </Dialog>
  )
}
