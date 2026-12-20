/**
 * The browsers a person can import signed-in sessions from (macOS). One table for the owner's own import (desktop main) and a Bot's import (daemon).
 * Design follows T3 Code's BrowserImport source list (MIT); the code is ours. Paths are relative to ~/Library.
 */
export type BrowserSourceId = 'chrome' | 'chromium' | 'edge' | 'brave' | 'vivaldi' | 'opera' | 'arc' | 'helium' | 'firefox' | 'zen' | 'safari'
export interface BrowserSource {
  id: BrowserSourceId
  name: string
  engine: 'chromium' | 'firefox' | 'safari'
  /** Folder under ~/Library holding the profiles. */
  lib: string[]
  /** Chromium family: the Keychain item that holds the cookie key. */
  keychain?: { service: string; account: string }
  /** Opera keeps its one profile in the root folder itself. */
  flat?: boolean
}
const chromium = (id: BrowserSourceId, name: string, dir: string[], account: string, service = `${account} Safe Storage`, flat?: boolean): BrowserSource =>
  ({ id, name, engine: 'chromium', lib: ['Application Support', ...dir], keychain: { service, account }, ...(flat ? { flat } : {}) })
export const BROWSER_SOURCES: readonly BrowserSource[] = [
  chromium('chrome', 'Chrome', ['Google', 'Chrome'], 'Chrome'),
  chromium('chromium', 'Chromium', ['Chromium'], 'Chromium'),
  chromium('edge', 'Microsoft Edge', ['Microsoft Edge'], 'Microsoft Edge'),
  chromium('brave', 'Brave', ['BraveSoftware', 'Brave-Browser'], 'Brave'),
  chromium('vivaldi', 'Vivaldi', ['Vivaldi'], 'Vivaldi'),
  chromium('opera', 'Opera', ['com.operasoftware.Opera'], 'Opera', undefined, true),
  chromium('arc', 'Arc', ['Arc', 'User Data'], 'Arc'),
  chromium('helium', 'Helium', ['net.imput.helium'], 'Helium', 'Helium Storage Key'),
  { id: 'firefox', name: 'Firefox', engine: 'firefox', lib: ['Application Support', 'Firefox'] },
  { id: 'zen', name: 'Zen', engine: 'firefox', lib: ['Application Support', 'zen'] },
  { id: 'safari', name: 'Safari', engine: 'safari', lib: ['Containers', 'com.apple.Safari', 'Data', 'Library', 'Cookies'] },
]
export const browserSource = (id: unknown): BrowserSource | undefined => BROWSER_SOURCES.find((s) => s.id === id)
