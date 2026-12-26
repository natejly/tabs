/**
 * The browsers a person can import signed-in sessions from (macOS, and Linux where `linux` is set). One table for the owner's own import (desktop main) and a Bot's import (daemon).
 * Design follows T3 Code's BrowserImport source list (MIT); the code is ours. `lib` paths are relative to ~/Library.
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
  /** Linux profile folders under the home folder (`.config/…` follows XDG_CONFIG_HOME): the package's, then snap and flatpak. `secret` is the keyring's `application` name. Absent: not offered on Linux. */
  linux?: { roots: string[]; secret?: string }
  /** Windows profile folders under %LOCALAPPDATA% (`roaming`: %APPDATA%). Absent: not offered on Windows. */
  win?: { dir: string[]; roaming?: boolean }
  /** Opera keeps its one profile in the root folder itself. */
  flat?: boolean
}
const chromium = (id: BrowserSourceId, name: string, dir: string[], account: string, service = `${account} Safe Storage`, flat?: boolean): BrowserSource =>
  ({ id, name, engine: 'chromium', lib: ['Application Support', ...dir], keychain: { service, account }, ...(flat ? { flat } : {}) })
const LINUX: Partial<Record<BrowserSourceId, NonNullable<BrowserSource['linux']>>> = {
  chrome: { roots: ['.config/google-chrome', '.var/app/com.google.Chrome/config/google-chrome'], secret: 'chrome' },
  chromium: { roots: ['.config/chromium', 'snap/chromium/common/chromium', '.var/app/org.chromium.Chromium/config/chromium'], secret: 'chromium' },
  edge: { roots: ['.config/microsoft-edge', '.var/app/com.microsoft.Edge/config/microsoft-edge'], secret: 'msedge' },
  brave: { roots: ['.config/BraveSoftware/Brave-Browser', 'snap/brave/current/.config/BraveSoftware/Brave-Browser', '.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser'], secret: 'brave' },
  vivaldi: { roots: ['.config/vivaldi', '.var/app/com.vivaldi.Vivaldi/config/vivaldi'], secret: 'chrome' },
  opera: { roots: ['.config/opera', 'snap/opera/current/.config/opera', '.var/app/com.opera.Opera/config/opera'], secret: 'chromium' },
  firefox: { roots: ['.mozilla/firefox', '.config/mozilla/firefox', 'snap/firefox/common/.mozilla/firefox', '.var/app/org.mozilla.firefox/.mozilla/firefox'] },
  zen: { roots: ['.config/zen', '.zen', '.var/app/app.zen_browser.zen/.zen', '.var/app/app.zen_browser.zen/zen'] },
}
const SOURCES: readonly BrowserSource[] = [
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
const WIN: Partial<Record<BrowserSourceId, NonNullable<BrowserSource['win']>>> = {
  chrome: { dir: ['Google', 'Chrome', 'User Data'] },
  chromium: { dir: ['Chromium', 'User Data'] },
  edge: { dir: ['Microsoft', 'Edge', 'User Data'] },
  brave: { dir: ['BraveSoftware', 'Brave-Browser', 'User Data'] },
  vivaldi: { dir: ['Vivaldi', 'User Data'] },
  opera: { dir: ['Opera Software', 'Opera Stable'], roaming: true },
  firefox: { dir: ['Mozilla', 'Firefox'], roaming: true },
  zen: { dir: ['zen'], roaming: true },
}
export const BROWSER_SOURCES: readonly BrowserSource[] = SOURCES.map((s) => ({ ...s, ...(LINUX[s.id] ? { linux: LINUX[s.id]! } : {}), ...(WIN[s.id] ? { win: WIN[s.id]! } : {}) }))
export const browserSource = (id: unknown): BrowserSource | undefined => BROWSER_SOURCES.find((s) => s.id === id)
