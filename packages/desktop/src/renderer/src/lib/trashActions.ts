import { api, errText } from '../api'
import { showError, showToast } from './toast'

type Owner = { agentId?: string; ownerKind?: 'crew' | 'section' }
const kind = (o: Owner) => (o.ownerKind ? ('crew' as const) : undefined)

/** Put trashed files back (a file's Trash id is its own id). Safe to call after the menu that trashed them has gone. */
async function restoreAll(o: Owner, ids: string[], folder?: string): Promise<void> {
  if (!o.agentId) return
  try {
    if (folder) await api.makeFolder(o.agentId, folder, kind(o)) // an empty folder has no file to bring it back
    for (const id of ids) await api.restoreTrash(o.agentId, id, kind(o))
  } catch (e) { showError(errText(e)) }
}

const moved = (o: Owner, ids: string[], folder?: string) =>
  showToast('Moved to Trash', { ms: 6000, parts: { title: 'Moved to Trash', description: 'Undo to put it back. It stays in Trash for 30 days.' }, undo: o.agentId ? { label: 'Undo', run: () => void restoreAll(o, ids, folder) } : undefined })

/** Move one file to Trash with an Undo toast. Rejects with the server's message. */
export async function trashFile(f: Owner & { id: string }): Promise<void> {
  await api.deleteFile(f.id)
  moved(f, [f.id])
}

/** Move a folder and everything in it to Trash with an Undo toast; resolves to how many files went. */
export async function trashFolder(o: Required<Pick<Owner, 'agentId'>> & Owner, path: string): Promise<number> {
  const r = await api.deleteFolder(o.agentId, path, kind(o))
  moved(o, r.ids, r.removed ? undefined : path)
  return r.removed
}
