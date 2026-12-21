/** A 1-based line (and column) to land on. */
export interface RemotePos { line: number; column?: number }
const goto = (p?: RemotePos): string => (p && Number.isInteger(p.line) && p.line > 0 ? `:${p.line}${Number.isInteger(p.column) && p.column! > 0 ? `:${p.column}` : ''}` : '')
const VSCODE_SCHEMES: Record<string, string> = { vscode: 'vscode', cursor: 'cursor', 'vscode-insiders': 'vscode-insiders', vscodium: 'vscodium', trae: 'trae', windsurf: 'windsurf', kiro: 'kiro', antigravity: 'antigravity' }
/** JetBrains Gateway's product code for each IDE id. */
const JETBRAINS_CODE: Record<string, string> = { idea: 'IU', aqua: 'QA', clion: 'CL', datagrip: 'DB', dataspell: 'DS', goland: 'GO', phpstorm: 'PS', pycharm: 'PY', rider: 'RD', rubymine: 'RM', rustrover: 'RR', webstorm: 'WS' }
const HOST = /^[A-Za-z0-9._-]+(@[A-Za-z0-9._-]+)?$/

/**
 * A deep link that opens a folder or file on another computer over SSH: VS Code family Remote-SSH, Zed, JetBrains Gateway. Null for an editor with no remote scheme, a bad host or a relative path.
 * ponytail: untested against real machines (no SSH host exists here); the Gateway link shape follows JetBrains' documented `jetbrains-gateway://connect#...`.
 */
export function remoteEditorUrl(editor: string, host: string, abs: string, pos?: RemotePos): string | null {
  if (!HOST.test(host) || !abs.startsWith('/') || abs.includes('..')) return null
  const p = abs.split('/').map(encodeURIComponent).join('/')
  if (Object.hasOwn(VSCODE_SCHEMES, editor)) return `${VSCODE_SCHEMES[editor]}://vscode-remote/ssh-remote+${encodeURIComponent(host)}${p}${goto(pos)}`
  if (editor === 'zed') return `zed://ssh/${host}${p}${goto(pos)}`
  if (Object.hasOwn(JETBRAINS_CODE, editor)) {
    const [user, h] = host.includes('@') ? host.split('@') as [string, string] : [undefined, host]
    return `jetbrains-gateway://connect#type=ssh&deploy=false&host=${encodeURIComponent(h)}${user ? `&user=${encodeURIComponent(user)}` : ''}&projectPath=${encodeURIComponent(abs)}&ideHint=${JETBRAINS_CODE[editor]}`
  }
  return null
}
