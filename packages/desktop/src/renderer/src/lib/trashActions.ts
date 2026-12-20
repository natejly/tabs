import type { Routine } from '@boathouse/protocol'
import { t, tn } from '../../../shared/i18n'
import { api, errText } from '../api'
import { showError, showToast } from './toast'
import { deleteWithUndo, undoToken } from './undoDelete'

type Owner = { agentId?: string; ownerKind?: 'crew' | 'section' }
const kind = (o: Owner) => (o.ownerKind ? ('crew' as const) : undefined)

/** Put trashed files (or canvases) back (an item's Trash id is its own id). Safe to call after the menu that trashed them has gone. */
async function restoreAll(o: Owner, ids: string[], folder?: string, onRestored?: () => void): Promise<void> {
  if (!o.agentId) return
  try {
    if (folder) await api.makeFolder(o.agentId, folder, kind(o)) // an empty folder has no file to bring it back
    for (const id of ids) await api.restoreTrash(o.agentId, id, kind(o))
    onRestored?.()
  } catch (e) { showError(errText(e)) }
}

const moved = (o: Owner, ids: string[], folder?: string, onRestored?: () => void) =>
  showToast(t('Moved to Trash'), { ms: 6000, parts: { title: t('Moved to Trash'), description: t('Undo to put it back. It stays in Trash for 30 days.') }, undo: o.agentId ? { label: t('Undo'), run: () => void restoreAll(o, ids, folder, onRestored) } : undefined })

/** Move one file to Trash with an Undo toast; `onRestored` runs after Undo has brought it back. Rejects with the server's message. */
export async function trashFile(f: Owner & { id: string }, onRestored?: () => void): Promise<void> {
  await api.deleteFile(f.id)
  moved(f, [f.id], undefined, onRestored)
}

/** Move one canvas to Trash with an Undo toast (its Trash id is its own id). */
export async function trashCanvas(c: { id: string; agentId?: string }, onRestored?: () => void): Promise<void> {
  await api.deleteCanvas(c.id)
  moved(c, [c.id], undefined, onRestored)
}

/** Move a folder and everything in it to Trash with an Undo toast; resolves to how many files went. */
export async function trashFolder(o: Required<Pick<Owner, 'agentId'>> & Owner, path: string): Promise<number> {
  const r = await api.deleteFolder(o.agentId, path, kind(o))
  moved(o, r.ids, r.removed ? undefined : path)
  return r.removed
}

/** Delete a routine now with a 10 s Undo. The server keeps the deleted routine and hands back a one-time token, so it returns exactly as it was (creator and trust flags included; run history is not kept). */
export function deleteRoutineUndoable(r: Routine, onChange?: () => void): Promise<void> {
  return deleteWithUndo({
    remove: () => api.deleteRoutine(r.id),
    restore: (d) => api.restoreRoutine(undoToken(d)),
    title: `Deleted ${r.name}`, description: 'Undo to bring the routine back. Its run history is not kept.', toast: showToast, onChange, onError: (e) => showError(errText(e)),
  })
}

/** Delete a memory now with a 10 s Undo; the server restores the line with its original source. */
export function deleteMemoryUndoable(m: { id: string }, onChange?: () => void): Promise<void> {
  return deleteWithUndo({
    remove: () => api.deleteMemory(m.id), restore: (d) => api.restoreMemory(undoToken(d)),
    title: 'Memory deleted', description: 'Undo to put it back.', toast: showToast, onChange, onError: (e) => showError(errText(e)),
  })
}
