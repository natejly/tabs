import path from 'node:path'

/** `vscode://file/<abs path>` (the scheme VS Code registers). Each path segment is encoded, so spaces and `#` survive. */
export const vscodeUrl = (abs: string): string => `vscode://file${abs.split('/').map(encodeURIComponent).join('/')}`

export interface EditorIo {
  exists(file: string): boolean
  openExternal(url: string): Promise<void>
  openPath(file: string): Promise<string>
}

/** Open an absolute file in VS Code; if nothing handles vscode://, in the operating system's default app. false = no such file. */
export async function openInEditor(file: unknown, io: EditorIo): Promise<'vscode' | 'default' | false> {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !io.exists(file)) return false
  try { await io.openExternal(vscodeUrl(file)); return 'vscode' } catch { /* no VS Code installed */ }
  return (await io.openPath(file)) === '' ? 'default' : false // openPath resolves to an error string, '' on success
}
