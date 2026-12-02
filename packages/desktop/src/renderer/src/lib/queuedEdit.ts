import type { Entry, ImageInput } from '@boathouse/protocol'
import { api } from '../api'
import { emit } from './bus'

/** A message waiting for the running turn that the owner can still take back: shown muted at the bottom, not unsent, not withdrawn. */
export const isEditable = (e: Entry): boolean => e.body.kind === 'user_message' && e.body.initiator === 'user' && (e.body.queued === true || e.body.steering === true) && !e.body.unsent && !e.body.withdrawn

/** The most recent editable waiting message of this chat: what Up arrow in an empty composer pulls back. */
export const lastEditable = (entries: Entry[]): Entry | undefined => { for (let i = entries.length - 1; i >= 0; i--) if (isEditable(entries[i]!)) return entries[i] }

/**
 * Take a waiting message back into the composer. The server withdraws it first (refusing with "Already sent" when the Bot read it meanwhile), so nothing is lost and nothing is sent twice:
 * only on success does the text go into the composer, which re-sends it at the END of the waiting messages when saved. Returns an error text, or null.
 */
export async function editQueued(entry: Entry): Promise<string | null> {
  if (entry.body.kind !== 'user_message') return null
  try {
    const r = await api.queuedAction(entry.agentId, entry.entryId, 'edit')
    emit('edit-queued', { agentId: entry.agentId, id: entry.entryId, text: r.text ?? entry.body.text, images: (entry.body.images ?? []) as ImageInput[] })
    return null
  } catch (e) { return e instanceof Error ? e.message : String(e) }
}
