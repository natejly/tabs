import { emit } from '../../../lib/bus'
import { viewApi } from './viewApi'

/** A file the Go to file / Search dialog picked, waiting for the Files view of that session to take it (the view may not be mounted yet). */
const pending = new Map<string, { path: string; line?: number }>()
export const requestOpenFile = (sessionId: string, path: string, line?: number): void => { pending.set(sessionId, { path, line }); emit('code:open-file', { sessionId }) }
export const takeOpenFile = (sessionId: string): { path: string; line?: number } | undefined => { const p = pending.get(sessionId); pending.delete(sessionId); return p }

/** Whether a path in the session is a folder. Its parent is listed and the name looked up: listing the path itself is refused (an error in the console) whenever it is a file, which it usually is. Only a name the parent does not settle is listed itself: a link, one past what a listing holds, or one it does not have (a disk that ignores case finds `Src` for `src`). */
export async function isFolder(sessionId: string, rel: string): Promise<boolean> {
  if (!rel) return true
  const cut = rel.lastIndexOf('/')
  const l = await viewApi.files(sessionId, cut < 0 ? '' : rel.slice(0, cut), true)
  const e = l.entries.find((x) => x.name === rel.slice(cut + 1))
  if (e && e.kind !== 'link') return e.kind === 'dir'
  return viewApi.files(sessionId, rel, true).then(() => true, () => false)
}

let asked: { sessionId: string } | null = null
/** Forgets the session's click still being looked up: its answer opens nothing. */
export const dropLinked = (sessionId: string): void => { if (asked?.sessionId === sessionId) asked = null }

/**
 * A plain click on a file link: a file shows over the chat, a folder opens in the panel. The path alone does not say which it is, so it is asked; a slow answer shows the file view meanwhile (`wait` ms) and swaps it
 * if it was a folder after all. A link with a line is always a file. Only the newest click opens anything.
 */
export async function openLinked(sessionId: string, rel: string, line: number | undefined, to: { show(): void; hide(): void; panel(): void }, ask = isFolder, wait = 300): Promise<void> {
  const mine = asked = { sessionId }
  if (!rel) return to.panel()
  if (line) return to.show()
  let shown = false
  const timer = setTimeout(() => { if (mine === asked) { shown = true; to.show() } }, wait)
  const folder = await ask(sessionId, rel).catch(() => false)
  clearTimeout(timer)
  if (mine !== asked) return
  if (!folder) return shown ? undefined : to.show()
  if (shown) to.hide()
  to.panel()
}
