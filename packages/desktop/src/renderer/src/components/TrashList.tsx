import type { TrashItem } from '@boathouse/protocol'
import { useState } from 'react'
import { kindIcon } from '../lib/thumb'
import { displayName } from '../lib/uploads'
import { Button, EmptyState, Modal } from '../ui'
import { Icon } from './icons'

const DAY = 86_400_000
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
export type TrashRow = TrashItem & { /** Whose file it was, when the list mixes Bots. */ owner?: string; agentId?: string }

/** What is in the Trash: restore, or Delete forever (and Empty Trash), which asks first because it cannot be undone. `forever` with no item empties everything listed. */
export function TrashList({ items, onRestore, onForever }: { items: TrashRow[] | null; onRestore(t: TrashRow): void; onForever(t?: TrashRow): void }) {
  const [ask, setAsk] = useState<TrashRow | 'all' | null>(null)
  return (
    <div className="stack gap">
      <div className="row gap">
        <span className="hint grow">Deleted files and canvases stay here for 30 days.</span>
        {!!items?.length && <Button type="button" onClick={() => setAsk('all')} size="sm">Empty Trash</Button>}
      </div>
      {!items?.length ? <EmptyState title="The Trash is empty." /> : (
        <ul className="list compact">
          {items.map((t) => {
            const left = Math.max(0, Math.ceil((t.expiresAt - Date.now()) / DAY))
            return (
              <li key={`${t.owner ?? ''}${t.tid}`} className="item-col">
                <span className="truncate item-title row gap"><Icon name={kindIcon(t.kind)} size={13} />{t.path}</span>
                <span className="row gap">
                  <span className="hint grow tnum">{t.owner ? `${t.owner} · ` : ''}{kb(t.size)} · removed in {left} day{left === 1 ? '' : 's'}</span>
                  <Button type="button" onClick={() => onRestore(t)} size="sm">Restore</Button>
                  <Button type="button" onClick={() => setAsk(t)} variant="danger" size="sm">Delete forever</Button>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {ask && (
        <Modal size="sm" title={ask === 'all' ? 'Delete everything in Trash forever?' : `Delete ${displayName(ask.name)} forever?`} onClose={() => setAsk(null)} footer={<>
          <Button type="button" onClick={() => setAsk(null)}>Cancel</Button>
          <Button type="button" variant="danger" onClick={() => { const a = ask; setAsk(null); onForever(a === 'all' ? undefined : a) }}>Delete forever</Button>
        </>}><p>This cannot be undone.</p></Modal>
      )}
    </div>
  )
}
