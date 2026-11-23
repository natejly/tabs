import type { Routine } from '@boathouse/protocol'

/** Undo window for deletes that are re-created from the deleted payload (routines, memories). */
export const UNDO_MS = 10_000

type Toast = (msg: string, o: { ms: number; parts: { title: string; description?: string }; undo: { label: string; run(): void } }) => void

/** What POST /api/routines needs to bring a deleted routine back. Run history and the webhook secret are not restorable. */
export function routinePayload(r: Routine) {
  return {
    agentId: r.agentId, name: r.name, trigger: r.trigger, until: r.until,
    ...(r.reminder ? { reminder: r.reminder } : { prompt: r.prompt }),
  }
}

/** Delete now, then offer Undo for UNDO_MS that re-creates it. `onError` gets a failed undo. */
export async function deleteWithUndo<T>(o: {
  remove(): Promise<unknown>
  restore(): Promise<T>
  title: string
  description: string
  toast: Toast
  onChange?(): void
  onError(e: unknown): void
}): Promise<void> {
  await o.remove()
  o.onChange?.()
  o.toast(o.title, { ms: UNDO_MS, parts: { title: o.title, description: o.description }, undo: { label: 'Undo', run: () => void o.restore().then(() => o.onChange?.()).catch(o.onError) } })
}

/** Plain-words list: "chats, routines and files". */
const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** Confirm copy for deleting a Bot. A hard delete runs ~25 plugin cleanups, so there is no undo; Archive is the reversible path. */
export function botDeleteCopy(name: string) {
  return {
    title: `Delete ${name}?`,
    body: `This permanently removes ${name}'s ${and(['chats', 'routines', 'files', 'memories'])}. It can't be undone. To keep them, archive the Bot instead.`,
    confirmLabel: 'Delete Bot',
  }
}

/** Confirm copy for deleting a crew. `files` is how many shared files it holds; `withFiles` is the "and its files" variant. */
export function crewDeleteCopy(name: string, files: number, withFiles: boolean) {
  const n = `${files} shared file${files === 1 ? '' : 's'}`
  const lost = withFiles
    ? `its chat, its routines${files ? ` and its ${n}` : ''}`
    : `its chat and its routines${files ? ` (its ${n} move to the main Bot)` : ''}`
  return {
    title: withFiles ? `Delete ${name} and its files?` : `Ungroup ${name}?`,
    body: `This removes ${lost}. The Bots in it stay, with their own chats. It can't be undone.`,
    confirmLabel: withFiles ? 'Delete crew and files' : 'Ungroup crew',
  }
}

/** Confirm copy for removing a custom provider; `users` are the Bots and settings that fall back to the default model. */
export function providerRemoveCopy(name: string, users: string[]) {
  const use = users.length ? ` ${users.join(', ')} use${users.length === 1 ? 's' : ''} it and will go back to the default model.` : ''
  return { title: `Remove ${name}?`, body: `Its saved key is deleted from this computer.${use}`, confirmLabel: 'Remove provider' }
}
