import { execFile } from 'node:child_process'
import { appendFileSync } from 'node:fs'

/** The paired extension's fixed ID (clients/browser-extension manifest key; the server's pair.ts checks the same one). */
export const EXTENSION_ID = 'ddhfbohjlpendkdhjjbhkbddcnmmfgik'

const isWeb = (raw: string): boolean => { try { return ['http:', 'https:'].includes(new URL(raw).protocol) } catch { return false } }

/**
 * What to hand to Chrome. http/https only. With the extension paired it is the extension's own handoff page, which opens the Bot's
 * side panel (Chrome needs a click for that) and then goes on to `url`; otherwise just the page.
 */
export function chromeTarget(raw: unknown, botId: unknown, paired: boolean): string | null {
  if (typeof raw !== 'string' || raw.length > 32_768 || !isWeb(raw)) return null
  const page = new URL(raw).href
  if (!paired || typeof botId !== 'string' || !/^[\w-]{1,64}$/.test(botId) || page.length > 2048) return page // the page rides inside the handoff URL: a long one goes straight to Chrome
  return `chrome-extension://${EXTENSION_ID}/handoff.html?bot=${encodeURIComponent(botId)}&url=${encodeURIComponent(page)}`
}

export interface ChromeIo {
  /** Opens `target` in Google Chrome specifically; rejects when Chrome is not installed. */
  chrome(target: string): Promise<void>
  /** The system's default browser, for a plain page. */
  fallback(url: string): Promise<void>
}

/** Owner gesture only (IPC from the app window). Returns what happened so the UI can say so. */
export async function openInChrome(raw: unknown, botId: unknown, paired: boolean, platform: string, io: ChromeIo): Promise<'chrome' | 'default' | 'bad-url'> {
  const target = chromeTarget(raw, botId, paired && platform === 'darwin')
  if (!target) return 'bad-url'
  if (platform === 'darwin') { try { await io.chrome(target); return 'chrome' } catch { /* no Chrome: the default browser gets the page */ } }
  await io.fallback(chromeTarget(raw, null, false)!)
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
