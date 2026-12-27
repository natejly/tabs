// Pure rules for window restore, crash reload and the quit prompt (no electron imports).
import { themeById, THEMES } from '@boathouse/protocol'
import { redact, redactDeep } from '@boathouse/protocol/redact'
import { t, tn } from '../shared/i18n'
export type Rect = { x: number; y: number; width: number; height: number }
export type SavedWindow = Partial<Rect> & { maximized?: boolean; fullScreen?: boolean }

const MIN_W = 760
const MIN_H = 480
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The saved bounds if they are sane and still overlap a display by at least 100 px each way; else null (use the default size, centred). */
export function restorableBounds(saved: SavedWindow, displays: Rect[]): (Rect & { maximized: boolean; fullScreen: boolean }) | null {
  const { x, y, width, height } = saved
  if (!num(x) || !num(y) || !num(width) || !num(height) || width < MIN_W || height < MIN_H) return null
  const seen = displays.some((d) => Math.min(x + width, d.x + d.width) - Math.max(x, d.x) >= 100 && Math.min(y + height, d.y + d.height) - Math.max(y, d.y) >= 100)
  return seen ? { x, y, width, height, maximized: saved.maximized === true, fullScreen: saved.fullScreen === true } : null
}

/** A stored or reported theme setting main understands: a built-in id or 'system'. Anything else (a custom theme arrives as its base, a stale id) follows the OS. */
export const cleanTheme = (v: unknown): string => (typeof v === 'string' && (v === 'system' || THEMES.some((x) => x.id === v)) ? v : 'system')
/** What nativeTheme.themeSource takes for a theme setting. */
export const themeSourceOf = (theme: string): 'system' | 'light' | 'dark' => (theme === 'system' ? 'system' : themeById(theme).base)
/** The colour behind a window's page: the theme's own background (the OS appearance picks Light or Dark for 'system'). */
export const windowBgOf = (theme: string, systemDark: boolean): string => themeById(theme === 'system' ? (systemDark ? 'dark' : 'light') : theme).t.bg

/** A computed CSS colour (`rgb(r, g, b)`, `rgba(r, g, b, 1)`) as #rrggbb; null for anything else, transparent or translucent (a popup page's own background is untrusted text, read back and sanitised here). */
export function cssColorToHex(c: unknown): string | null {
  const m = typeof c === 'string' ? /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(c.trim()) : null
  if (!m) return null
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4])
  const ch = [m[1], m[2], m[3]].map(Number)
  if (!(a >= 1) || ch.some((n) => n > 255)) return null
  return `#${ch.map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

/** Closes a window the AppKit way: a full screen window leaves full screen first (hiding it in place leaves an empty Space), then hides. */
export function hideWindow(w: { isFullScreen(): boolean; setFullScreen(on: boolean): void; once(ev: 'leave-full-screen', fn: () => void): unknown; hide(): void }): void {
  if (!w.isFullScreen()) return w.hide()
  w.once('leave-full-screen', () => w.hide())
  w.setFullScreen(false)
}

/** Delay before reloading a window whose renderer died: 1 s, 2 s, 4 s, 8 s, 16 s, then give up (null). */
export const reloadDelay = (attempt: number): number | null => (attempt >= 5 ? null : 1000 * 2 ** attempt)

/** A renderer that exited on purpose is not a crash. */
export const isCrashReason = (reason: string): boolean => reason !== 'clean-exit' && reason !== 'killed'

export function quitPrompt(running: number): { message: string; detail: string } {
  return {
    message: tn(running, 'A Bot is still working. Quit anyway?', '{n} Bots are still working. Quit anyway?'),
    detail: t('Quitting stops their runs. Close the window instead to keep them going in the menu bar.'),
  }
}

/**
 * Chrome's hold-to-quit, for menu accelerator presses (the menu gives no key-up, so a hold shows as key repeat).
 * 'show' = first press, show the hint; 'quit' = double press within 320 ms, or (mode `hold`) a repeat stream (gaps <= 200 ms) held for 1 s.
 * ponytail: the repeat stream is inferred from timing; a real key-up tap would need a native event tap.
 */
export function makeQuitGate(mode: () => 'hold' | 'double' = () => 'hold'): (now: number) => 'show' | 'quit' {
  let first = 0, last = 0, presses = 0
  return (now) => {
    if (!first || now - first >= 1500) { first = last = now; presses = 1; return 'show' }
    const gap = now - last
    last = now
    presses++
    return (presses === 2 && gap <= 320) || (mode() === 'hold' && gap <= 200 && now - first >= 1000) ? 'quit' : 'show' // Settings > General > Quit shortcut: `double` ignores the held repeat stream
  }
}

/** What the splash says while the server starts; `step` comes from the server's upgrade-progress file while a database upgrade runs. */
export const splashText = (step: { step: number; of: number } | null): string => (step ? `Finishing update · step ${step.step} of ${step.of}` : 'Starting Tabs…')

const LOG_LINES = 12
const lastLines = (log: string): string[] => log.trimEnd().split('\n').slice(-LOG_LINES)
/** One line of server.log as the server's log.ts writes it, or null for plain output. */
function serverLine(line: string): { ts?: unknown; msg?: unknown; fields?: { source?: unknown; fatal?: unknown } | null } | null {
  try { const j = JSON.parse(line) as unknown; return j && typeof j === 'object' && !Array.isArray(j) ? j : null } catch { return null }
}
/** The last `max` characters of a log, whole lines only: a cut one would miss the start of a key, and the rest of it would not be recognized. */
export const logTail = (log: string, max = 65_536): string => {
  if (log.length <= max) return log
  const cut = log.indexOf('\n', log.length - max - 1)
  return cut < 0 ? '' : log.slice(cut + 1)
}
/** A log with its secrets hidden. A JSON line is also read as values: inside one, quotes are escaped and the text rules miss `\"token\":\"...\"`. */
export const redactLog = (log: string): string => redact(log.split('\n').map((l) => { const j = serverLine(l); return j ? JSON.stringify(redactDeep(j)) : l }).join('\n'))
/** ensureServer's error for a server that ends again and again: it does not know why, server.log does. */
export const KEEPS_EXITING = 'Server keeps exiting during startup (see logs/server.log)'
/** The message the server ended on, when the last lines of `log` hold one from after `since`: one from an earlier run says nothing about this start. */
function endedOn(log: string, since: number): string | undefined {
  const last = lastLines(log).map(serverLine).reverse().find((j) => j?.fields?.source === 'uncaughtException' || j?.fields?.fatal === true)
  if (typeof last?.msg !== 'string' || !(Date.parse(String(last.ts)) >= since)) return undefined
  const text = redact(last.msg).trim()
  return (text.length > 1500 ? `${text.slice(0, 1500)}…` : text) || undefined
}
/** Body of the "Tabs could not start its server" dialog: the server's own reason, else the error and the words of the log's last lines (Copy details has the lines themselves). */
export function startupFailureText(message: string, log: string, since: number): string {
  const why = message === KEEPS_EXITING && endedOn(log, since)
  if (why) return why
  const words = redact(log.split('\n').map((l) => { const j = serverLine(l); return typeof j?.msg === 'string' ? j.msg : l }).join('\n'))
  return startupFailureDetail(message, logTail(words, 4000) || words.slice(-4000))
}
/** The error and the end of server.log, as Copy details copies them. */
export const startupFailureDetail = (message: string, log: string): string => (log.trim() ? `${message}\n\n${lastLines(log).join('\n')}` : message)
