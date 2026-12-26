import { emit } from '../../../lib/bus'

/** Files dropped on a session's row wait here until its message box is up (it may not be mounted yet). Stale ones are not attached later. */
const held = new Map<string, { files: File[]; at: number }>()
export function holdFiles(sessionId: string, files: File[]): void {
  if (!files.length) return
  held.set(sessionId, { files, at: Date.now() })
  emit('code-add-files', { sessionId, files: [] }) // a box already on screen takes them now
}
export function takeHeld(sessionId: string): File[] {
  const h = held.get(sessionId)
  held.delete(sessionId)
  return h && Date.now() - h.at < 30_000 ? h.files : []
}
