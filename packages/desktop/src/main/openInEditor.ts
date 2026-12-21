import path from 'node:path'

/** `vscode://file/<abs path>` (the scheme VS Code registers). Each path segment is encoded, so spaces and `#` survive. */
export const vscodeUrl = (abs: string, pos?: Pos): string => `vscode://file${abs.split('/').map(encodeURIComponent).join('/')}${goto(pos)}`

export const cursorUrl = (abs: string, pos?: Pos): string => `cursor://file${abs.split('/').map(encodeURIComponent).join('/')}${goto(pos)}`

/** A 1-based line (and column) to land on. */
export interface Pos { line: number; column?: number }
const goto = (p?: Pos): string => (p && Number.isInteger(p.line) && p.line > 0 ? `:${p.line}${Number.isInteger(p.column) && p.column! > 0 ? `:${p.column}` : ''}` : '')

/** VS Code family URL schemes, for the editors that take `scheme://file/<path>:line:col`. */
const URL_EDITORS: Record<string, string> = { vscode: 'vscode', cursor: 'cursor', 'vscode-insiders': 'vscode-insiders', vscodium: 'vscodium', trae: 'trae', windsurf: 'windsurf', kiro: 'kiro', antigravity: 'antigravity' }

export { remoteEditorUrl } from '../shared/remoteEditor'

export interface EditorIo {
  exists(file: string): boolean
  isDir(file: string): boolean
  /** Show the file in Finder. */
  reveal(file: string): void
  openExternal(url: string): Promise<void>
  openPath(file: string): Promise<string>
  /** `open -a <app> <file>`: resolves false when the app is not installed. */
  openApp(app: string, file: string): Promise<boolean>
  /** Where editor apps are installed (see APP_DIRS); lets a JetBrains IDE be started with its own launcher. */
  appDirs?: string[]
  /** Run an editor's launcher with arguments (no shell). */
  run?(bin: string, args: string[]): Promise<boolean>
  /** Folders a path must sit inside (the session's worktree, or the owner's home). Absent = no check. */
  roots?: string[]
  /** The real path (every link resolved), or undefined when it cannot be. With it, roots and file types are judged on what a path points at, not on its name. */
  real?(file: string): string | undefined
}

export const inside = (file: string, root: string): boolean => { const r = path.relative(root, file); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }

/** Where `file` really is, if it sits inside one of `roots` (also judged by real path); undefined = refused. With no `real`, names only (a test seam). */
export function confined(file: string, roots: string[], real?: EditorIo['real']): string | undefined {
  if (!real) return roots.some((r) => inside(path.resolve(file), path.resolve(r))) ? file : undefined
  const at = real(file)
  return at && roots.some((r) => { const rr = real(r); return !!rr && inside(at, rr) }) ? at : undefined
}

/** Files the OS default app may open from the tree: documents, images, media and plain data. Scripts, apps and anything executable are not here, so nothing runs. */
const DATA_FILE = /\.(pdf|png|jpe?g|gif|webp|svg|bmp|ico|heic|avif|mp[34]|mov|m4a|wav|webm|txt|md|csv|tsv|json|ya?ml|xml|log|docx?|xlsx?|pptx?|key|pages|numbers|rtf|html?)$/i

/** The apps the details panel's "Open in" menu can name (never an arbitrary app name from the renderer). */
export const EDITOR_APPS: Record<string, string> = {
  cursor: 'Cursor', vscode: 'Visual Studio Code', 'vscode-insiders': 'Visual Studio Code - Insiders', vscodium: 'VSCodium', trae: 'Trae', windsurf: 'Windsurf', kiro: 'Kiro', antigravity: 'Antigravity', devin: 'Devin', zed: 'Zed', xcode: 'Xcode', finder: 'Finder', terminal: 'Terminal',
  idea: 'IntelliJ IDEA', aqua: 'Aqua', clion: 'CLion', datagrip: 'DataGrip', dataspell: 'DataSpell', goland: 'GoLand', phpstorm: 'PhpStorm', pycharm: 'PyCharm', rider: 'Rider', rubymine: 'RubyMine', rustrover: 'RustRover', webstorm: 'WebStorm',
}
/** JetBrains ids -> the launcher inside the app bundle; it takes `--line N --column C <file>`, which `open -a` cannot pass to a running IDE. */
const JETBRAINS_BIN: Record<string, string> = { idea: 'idea', aqua: 'aqua', clion: 'clion', datagrip: 'datagrip', dataspell: 'dataspell', goland: 'goland', phpstorm: 'phpstorm', pycharm: 'pycharm', rider: 'rider', rubymine: 'rubymine', rustrover: 'rustrover', webstorm: 'webstorm' }
/** Where an editor app can be installed: the system folder, the user's, and JetBrains Toolbox's. */
const APP_DIRS = ['/Applications', '~/Applications', '~/Applications/JetBrains Toolbox']
const appDirs = (home: string): string[] => APP_DIRS.map((d) => (d.startsWith('~') ? path.join(home, d.slice(1)) : d))
/** The editors (never Finder or Terminal) whose app is on this computer, in picker order. */
export function installedEditors(exists: (p: string) => boolean, home: string): string[] {
  const dirs = appDirs(home)
  return Object.keys(EDITOR_APPS).filter((id) => id !== 'finder' && id !== 'terminal' && dirs.some((d) => exists(path.join(d, `${EDITOR_APPS[id]}.app`))))
}
const bundleOf = (io: EditorIo, app: string): string | undefined => io.appDirs?.map((d) => path.join(d, `${app}.app`)).find((p) => io.exists(p))

/**
 * Open an absolute path in VS Code, else Cursor. A folder with neither opens in Finder. A FILE is never handed to the OS's default app (`openPath` would run an
 * executable, a .command or a .terminal file from a worktree an agent wrote): with no editor it is revealed in Finder instead. false = no such path.
 */
export async function openInEditor(file: unknown, io: EditorIo, editor?: unknown, pos?: Pos): Promise<'vscode' | 'cursor' | 'default' | false> {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !io.exists(file)) return false
  let target = file // what the checks below judge: the real path when the host can resolve one
  if (io.roots) { const at = confined(file, io.roots, io.real); if (!at) return false; target = at } // fail closed outside the allowed roots, and for a link that leads out of them
  else if (io.real) { const at = io.real(file); if (!at) return false; target = at }
  if (editor === 'default') return !io.isDir(target) && DATA_FILE.test(file) && DATA_FILE.test(target) && (await io.openPath(target)) === '' ? 'default' : false // the tree's Open: data files only, never something that can run
  if (typeof editor === 'string' && Object.hasOwn(EDITOR_APPS, editor)) {
    const app = EDITOR_APPS[editor]!
    // A file at a line: the editors with a URL scheme go to it; the rest open the file without the line.
    if (pos && !io.isDir(file) && Object.hasOwn(URL_EDITORS, editor)) { try { await io.openExternal(`${URL_EDITORS[editor]}://file${file.split('/').map(encodeURIComponent).join('/')}${goto(pos)}`); return 'default' } catch { /* not registered: fall to open -a */ } }
    if (pos && !io.isDir(file) && Object.hasOwn(JETBRAINS_BIN, editor) && io.run) {
      const b = bundleOf(io, app)
      if (b && (await io.run(path.join(b, 'Contents/MacOS', JETBRAINS_BIN[editor]!), ['--line', String(pos.line), ...(pos.column && pos.column > 0 ? ['--column', String(pos.column)] : []), file]))) return 'default'
    }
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
