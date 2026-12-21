import { Modal, Button } from '../ui'
import { t } from '../../../shared/i18n'

/** "Already handles" check shown before creating a Bot that overlaps an existing one. */
export function OverlapDialog({ name, role, onUse, onAdd, onCreate, onClose }: { name: string; role: string; onUse(): void; onAdd(): void; onCreate(): void; onClose(): void }) {
  return (
    <Modal title={t('Similar Bot found')} onClose={onClose} footer={
      <>
        <Button type="button" onClick={onUse}>{t('Use it instead')}</Button>
        <Button type="button" onClick={onAdd}>{t('Add this job to it')}</Button>
        <span className="spacer" />
        <Button type="button" onClick={onCreate} variant="primary">{t('Create anyway')}</Button>
      </>
    }>
      <p>{t('{name}{v1} may already do this job. Use it instead, add this job to it, or create anyway?', { name, v1: role ? ` (${role})` : '' })}</p>
    </Modal>
  )
}
