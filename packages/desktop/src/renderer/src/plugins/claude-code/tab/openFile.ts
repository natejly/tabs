import { emit } from '../../../lib/bus'

/** A file the Go to file / Search dialog picked, waiting for the Files view of that session to take it (the view may not be mounted yet). */
const pending = new Map<string, { path: string; line?: number }>()
export const requestOpenFile = (sessionId: string, path: string, line?: number): void => { pending.set(sessionId, { path, line }); emit('code:open-file', { sessionId }) }
export const takeOpenFile = (sessionId: string): { path: string; line?: number } | undefined => { const p = pending.get(sessionId); pending.delete(sessionId); return p }
