import { execFile } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const isWeb = (raw: string): boolean => { try { return ['http:', 'https:'].includes(new URL(raw).protocol) } catch { return false } }

/** What to hand to Chrome: the page itself, http/https only. */
export function chromeTarget(raw: unknown): string | null {
  return typeof raw === 'string' && raw.length <= 32_768 && isWeb(raw) ? new URL(raw).href : null
}

export interface ChromeIo {
  /** Opens `target` in Google Chrome specifically; rejects when Chrome is not installed. */
  chrome(target: string): Promise<void>
  /** The system's default browser, for a plain page. */
  fallback(url: string): Promise<void>
}

/** Owner gesture only (IPC from the app window). Returns what happened so the UI can say so. */
export async function openInChrome(raw: unknown, platform: string, io: ChromeIo): Promise<'chrome' | 'default' | 'bad-url'> {
  const target = chromeTarget(raw)
  if (!target) return 'bad-url'
  if (platform === 'darwin') { try { await io.chrome(target); return 'chrome' } catch { /* no Chrome: the default browser gets the page */ } }
  await io.fallback(target)
  return 'default'
}

/** `open -a "Google Chrome" <target>`: an argument vector, no shell. BOATHOUSE_OPEN_IN_CHROME_STUB=<file> logs the target there instead (tests never touch a real Chrome). */
export function chromeLauncher(openDefault: (url: string) => Promise<void>): ChromeIo {
  const stub = process.env.BOATHOUSE_OPEN_IN_CHROME_STUB
  if (stub) return { chrome: async (t) => appendFileSync(stub, `chrome ${t}\n`), fallback: async (u) => appendFileSync(stub, `default ${u}\n`) }
  return {
    chrome: (t) => new Promise((res, rej) => execFile('/usr/bin/open', ['-a', 'Google Chrome', t], (e) => (e ? rej(e) : res()))),
    fallback: openDefault,
  }
}
