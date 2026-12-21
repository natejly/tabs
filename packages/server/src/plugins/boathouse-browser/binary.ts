import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const NO_BROWSER = 'No Chrome or Chromium was found on the server computer. Install Google Chrome, or set BOATHOUSE_BROWSER_BIN to a Chromium-based browser executable.'

/** Playwright's downloaded Chromium (macOS cache, or ~/.cache on Linux), newest first. `tabs browser setup` puts it there. */
export function playwrightChromium(home: string, platform: NodeJS.Platform = process.platform): string[] {
  const root = platform === 'darwin' ? join(home, 'Library', 'Caches', 'ms-playwright') : join(home, '.cache', 'ms-playwright')
  const bins = platform === 'darwin' ? ['chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'] : ['chrome-linux64/chrome', 'chrome-linux/chrome']
  try {
    return readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9))).flatMap((d) => bins.map((m) => join(root, d, m)))
  } catch { return [] }
}

/** An installed Chromium-family browser: explicit override, then Chrome, Chromium, Brave, Edge, then Playwright's. Throws NO_BROWSER. Never the owner's profile: the caller always passes its own --user-data-dir. */
export function findBrowser(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync, home = homedir()): string {
  const apps = ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Chromium.app/Contents/MacOS/Chromium', 'Brave Browser.app/Contents/MacOS/Brave Browser', 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
  const list = [...(env.BOATHOUSE_BROWSER_BIN ? [env.BOATHOUSE_BROWSER_BIN] : []), ...apps.flatMap((a) => [`/Applications/${a}`, join(home, 'Applications', a)]), ...playwrightChromium(home), '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  const hit = list.find((p) => exists(p))
  if (!hit) throw new Error(NO_BROWSER)
  return hit
}
