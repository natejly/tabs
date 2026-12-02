import path from 'node:path'

/** `vscode://file/<abs path>` (the scheme VS Code registers). Each path segment is encoded, so spaces and `#` survive. */
export const vscodeUrl = (abs: string): string => `vscode://file${abs.split('/').map(encodeURIComponent).join('/')}`

export const cursorUrl = (abs: string): string => `cursor://file${abs.split('/').map(encodeURIComponent).join('/')}`

export interface EditorIo {
  exists(file: string): boolean
  isDir(file: string): boolean
  /** Show the file in Finder. */
  reveal(file: string): void
  openExternal(url: string): Promise<void>
  openPath(file: string): Promise<string>
  /** `open -a <app> <file>`: resolves false when the app is not installed. */
  openApp(app: string, file: string): Promise<boolean>
  /** Folders a path must sit inside (the session's worktree, or the owner's home). Absent = no check. */
  roots?: string[]
}

const inside = (file: string, root: string): boolean => { const r = path.relative(root, file); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }

/** The apps the details panel's "Open in" menu can name (never an arbitrary app name from the renderer). */
export const EDITOR_APPS: Record<string, string> = { cursor: 'Cursor', vscode: 'Visual Studio Code', zed: 'Zed', xcode: 'Xcode', finder: 'Finder', terminal: 'Terminal' }

/**
 * Open an absolute path in VS Code, else Cursor. A folder with neither opens in Finder. A FILE is never handed to the OS's default app (`openPath` would run an
 * executable, a .command or a .terminal file from a worktree an agent wrote): with no editor it is revealed in Finder instead. false = no such path.
 */
export async function openInEditor(file: unknown, io: EditorIo, editor?: unknown): Promise<'vscode' | 'cursor' | 'default' | false> {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !io.exists(file)) return false
  if (io.roots && !io.roots.some((r) => inside(path.resolve(file), path.resolve(r)))) return false // fail closed outside the allowed roots
  if (typeof editor === 'string' && Object.hasOwn(EDITOR_APPS, editor)) {
    const app = EDITOR_APPS[editor]!
    if (!io.isDir(file)) {
      // Terminal, Finder and Xcode would run or open a file; hand them its folder instead (Finder reveals the file). Editors may open files.
      if (editor === 'finder') { io.reveal(file); return 'default' }
      if (editor === 'terminal' || editor === 'xcode') return (await io.openApp(app, path.dirname(file))) ? 'default' : false
    }
    return (await io.openApp(app, file)) ? 'default' : false
  }
  try { await io.openExternal(vscodeUrl(file)); return 'vscode' } catch { /* no VS Code installed */ }
  try { await io.openExternal(cursorUrl(file)); return 'cursor' } catch { /* no Cursor either */ }
  if (io.isDir(file)) return (await io.openPath(file)) === '' ? 'default' : false // a folder opens in Finder; nothing runs
  io.reveal(file)
  return 'default'
}
