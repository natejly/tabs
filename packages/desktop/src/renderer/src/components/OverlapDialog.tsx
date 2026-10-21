import { Modal } from '../ui'

/** "Already handles" check shown before creating a Bot that overlaps an existing one. */
export function OverlapDialog({ name, role, onUse, onAdd, onCreate, onClose }: { name: string; role: string; onUse(): void; onAdd(): void; onCreate(): void; onClose(): void }) {
  return (
    <Modal title="Similar Bot found" onClose={onClose} footer={
      <>
        <button type="button" className="btn" onClick={onUse}>Use it instead</button>
        <button type="button" className="btn" onClick={onAdd}>Add this job to it</button>
        <span className="spacer" />
        <button type="button" className="btn primary" onClick={onCreate}>Create anyway</button>
      </>
    }>
      <p>{name}{role ? ` (${role})` : ''} may already do this job. Use it instead, add this job to it, or create anyway?</p>
    </Modal>
  )
}
