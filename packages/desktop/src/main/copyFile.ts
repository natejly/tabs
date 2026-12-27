import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { confined } from './openInEditor'

export interface CopyIo {
  /** Folders a file may come from. */
  roots: string[]
  platform: NodeJS.Platform
  /** Puts these formats on the system clipboard, all at once. */
  write(formats: Record<string, string>): Promise<void>
}

/** The real path of a file that may be copied: a regular file whose real path is under a root. A folder, a missing file, a device and a link that leads out of the roots are refused. The disk is never asked in the main process's own thread: a menu asks this, and one that does not answer (a network mount) would hold every window. ponytail: each ask it leaves hanging still holds one of Node's four file threads. */
export async function copyable(file: unknown, { roots }: Pick<CopyIo, 'roots'>): Promise<string | undefined> {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return undefined
  try {
    const real = new Map(await Promise.all([file, ...roots].map(async (f) => [f, await realpath(f).catch(() => undefined)] as const)))
    const at = confined(file, roots, (f) => real.get(f))
    return at && (await stat(at)).isFile() ? at : undefined
  } catch { return undefined }
}

/** What a copied file is on the clipboard. Electron turns `text/uri-list` into the system's own "copied files" type (file URLs on macOS); Linux file managers built on GTK paste only from theirs. */
export function fileFormats(file: string, platform: NodeJS.Platform): Record<string, string> {
  const uri = pathToFileURL(file).href
  return { 'text/uri-list': uri, ...(platform === 'linux' ? { 'electron application/osclipboard;format="x-special/gnome-copied-files"': `copy\n${uri}` } : {}) }
}

/** Puts the file itself on the clipboard, ready to paste into a file manager or a chat app. The real path goes on, so a link changed afterwards cannot hand out another file. false = refused, or the clipboard did not take it. */
export async function copyFile(file: unknown, io: CopyIo): Promise<boolean> {
  const at = await copyable(file, io)
  if (!at) return false
  try { await io.write(fileFormats(at, io.platform)); return true } catch { return false }
}
