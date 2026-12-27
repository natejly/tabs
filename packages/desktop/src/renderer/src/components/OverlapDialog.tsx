import { Modal, Button } from '../ui'
import { t } from '../../../shared/i18n'

/** "Already handles" check shown before creating a Bot that overlaps an existing one. */
export function OverlapDialog({ name, role, onUse, onAdd, onCreate, onClose }: { name: string; role: string; onUse(): void; onAdd(): void; onCreate(): void; onClose(): void }) {
  return (
    <Modal title={t('Similar Bot found')} onClose={onClose} footer={
      <>
        <Button type="button" onClick={onCreate}>{t('Create anyway')}</Button>
        <span className="spacer" />
        <Button type="button" onClick={onAdd}>{t('Add this job to it')}</Button>
        <Button type="button" onClick={onUse} variant="primary">{t('Use it instead')}</Button>
      </>
    }>
      <p>{t('{name}{v1} may already do this job.', { name, v1: role ? ` (${role})` : '' })}</p>
    </Modal>
  )
}
