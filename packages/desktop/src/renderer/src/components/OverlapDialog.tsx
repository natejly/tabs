import { Modal, Button } from '../ui'

/** "Already handles" check shown before creating a Bot that overlaps an existing one. */
export function OverlapDialog({ name, role, onUse, onAdd, onCreate, onClose }: { name: string; role: string; onUse(): void; onAdd(): void; onCreate(): void; onClose(): void }) {
  return (
    <Modal title="Similar Bot found" onClose={onClose} footer={
      <>
        <Button type="button" onClick={onUse}>Use it instead</Button>
        <Button type="button" onClick={onAdd}>Add this job to it</Button>
        <span className="spacer" />
        <Button type="button" onClick={onCreate} variant="primary">Create anyway</Button>
      </>
    }>
      <p>{name}{role ? ` (${role})` : ''} may already do this job. Use it instead, add this job to it, or create anyway?</p>
    </Modal>
  )
}
