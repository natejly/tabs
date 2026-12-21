// Pure rules for window restore, crash reload and the quit prompt (no electron imports).
import { t, tn } from '../shared/i18n'
export type Rect = { x: number; y: number; width: number; height: number }
export type SavedWindow = Partial<Rect> & { maximized?: boolean; fullScreen?: boolean }

const MIN_W = 760
const MIN_H = 480
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The saved bounds if they are sane and still overlap a display by at least 100 px each way; else null (use the default size, centred). */
export function restorableBounds(saved: SavedWindow, displays: Rect[]): (Rect & { maximized: boolean }) | null {
  const { x, y, width, height } = saved
  if (!num(x) || !num(y) || !num(width) || !num(height) || width < MIN_W || height < MIN_H) return null
  const seen = displays.some((d) => Math.min(x + width, d.x + d.width) - Math.max(x, d.x) >= 100 && Math.min(y + height, d.y + d.height) - Math.max(y, d.y) >= 100)
  return seen ? { x, y, width, height, maximized: saved.maximized === true } : null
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
