// Pure rules for window restore, crash reload and the quit prompt (no electron imports).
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
    message: running === 1 ? 'A Bot is still working. Quit anyway?' : `${running} Bots are still working. Quit anyway?`,
    detail: 'Quitting stops their runs. Close the window instead to keep them going in the menu bar.',
  }
}
