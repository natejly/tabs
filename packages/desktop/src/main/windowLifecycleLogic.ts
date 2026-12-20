// Pure rules for window restore, crash reload and the quit prompt (no electron imports).
import { themeById, THEMES } from '@boathouse/protocol'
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

const lastLines = (log: string, n: number): string => log.trimEnd().split('\n').slice(-n).join('\n')
/** Body of the "Tabs could not start" dialog: the error and the end of server.log. */
export const startupFailureDetail = (message: string, log: string): string => (log.trim() ? `${message}\n\n${lastLines(log, 12)}` : message)
