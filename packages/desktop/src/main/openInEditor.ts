import path from 'node:path'

/** `vscode://file/<abs path>` (the scheme VS Code registers). Each path segment is encoded, so spaces and `#` survive. */
export const vscodeUrl = (abs: string, pos?: Pos): string => `vscode://file${abs.split('/').map(encodeURIComponent).join('/')}${goto(pos)}`

export const cursorUrl = (abs: string, pos?: Pos): string => `cursor://file${abs.split('/').map(encodeURIComponent).join('/')}${goto(pos)}`

/** A 1-based line (and column) to land on. */
export interface Pos { line: number; column?: number }
const goto = (p?: Pos): string => (p && Number.isInteger(p.line) && p.line > 0 ? `:${p.line}${Number.isInteger(p.column) && p.column! > 0 ? `:${p.column}` : ''}` : '')

/** VS Code family URL schemes, for the editors that take `scheme://file/<path>:line:col`. */
const URL_EDITORS: Record<string, string> = { vscode: 'vscode', cursor: 'cursor', 'vscode-insiders': 'vscode-insiders', vscodium: 'vscodium', trae: 'trae', windsurf: 'windsurf' }

/**
 * A deep link that opens a folder or file on another computer over SSH (VS Code family Remote-SSH, Zed). Null for an editor with no remote scheme or a bad host.
 * ponytail: nothing calls this yet; the paired-computer SSH host is not in the machine record. Wire it where a machine gains an ssh address.
 */
export function remoteEditorUrl(editor: string, host: string, abs: string, pos?: Pos): string | null {
  if (!/^[A-Za-z0-9._-]+(@[A-Za-z0-9._-]+)?$/.test(host) || !path.posix.isAbsolute(abs)) return null
  const p = abs.split('/').map(encodeURIComponent).join('/')
  if (Object.hasOwn(URL_EDITORS, editor)) return `${URL_EDITORS[editor]}://vscode-remote/ssh-remote+${encodeURIComponent(host)}${p}${goto(pos)}`
  if (editor === 'zed') return `zed://ssh/${host}${p}${goto(pos)}`
  return null
}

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

/** Files the OS default app may open from the tree: documents, images, media and plain data. Scripts, apps and anything executable are not here, so nothing runs. */
const DATA_FILE = /\.(pdf|png|jpe?g|gif|webp|svg|bmp|ico|heic|avif|mp[34]|mov|m4a|wav|webm|txt|md|csv|tsv|json|ya?ml|xml|log|docx?|xlsx?|pptx?|key|pages|numbers|rtf|html?)$/i

/** The apps the details panel's "Open in" menu can name (never an arbitrary app name from the renderer). */
export const EDITOR_APPS: Record<string, string> = { cursor: 'Cursor', vscode: 'Visual Studio Code', 'vscode-insiders': 'Visual Studio Code - Insiders', vscodium: 'VSCodium', trae: 'Trae', windsurf: 'Windsurf', zed: 'Zed', xcode: 'Xcode', finder: 'Finder', terminal: 'Terminal' }

/**
 * Open an absolute path in VS Code, else Cursor. A folder with neither opens in Finder. A FILE is never handed to the OS's default app (`openPath` would run an
 * executable, a .command or a .terminal file from a worktree an agent wrote): with no editor it is revealed in Finder instead. false = no such path.
 */
export async function openInEditor(file: unknown, io: EditorIo, editor?: unknown, pos?: Pos): Promise<'vscode' | 'cursor' | 'default' | false> {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !io.exists(file)) return false
  if (io.roots && !io.roots.some((r) => inside(path.resolve(file), path.resolve(r)))) return false // fail closed outside the allowed roots
  if (editor === 'default') return !io.isDir(file) && DATA_FILE.test(file) && (await io.openPath(file)) === '' ? 'default' : false // the tree's Open: data files only, never something that can run
  if (typeof editor === 'string' && Object.hasOwn(EDITOR_APPS, editor)) {
    const app = EDITOR_APPS[editor]!
    // A file at a line: the editors with a URL scheme go to it; the rest open the file without the line.
    if (pos && !io.isDir(file) && Object.hasOwn(URL_EDITORS, editor)) { try { await io.openExternal(`${URL_EDITORS[editor]}://file${file.split('/').map(encodeURIComponent).join('/')}${goto(pos)}`); return 'default' } catch { /* not registered: fall to open -a */ } }
    if (!io.isDir(file)) {
      // Terminal, Finder and Xcode would run or open a file; hand them its folder instead (Finder reveals the file). Editors may open files.
      if (editor === 'finder') { io.reveal(file); return 'default' }
      if (editor === 'terminal' || editor === 'xcode') return (await io.openApp(app, path.dirname(file))) ? 'default' : false
    }
    return (await io.openApp(app, file)) ? 'default' : false
  }
  try { await io.openExternal(vscodeUrl(file, pos)); return 'vscode' } catch { /* no VS Code installed */ }
  try { await io.openExternal(cursorUrl(file, pos)); return 'cursor' } catch { /* no Cursor either */ }
  if (io.isDir(file)) return (await io.openPath(file)) === '' ? 'default' : false // a folder opens in Finder; nothing runs
  io.reveal(file)
  return 'default'
}
