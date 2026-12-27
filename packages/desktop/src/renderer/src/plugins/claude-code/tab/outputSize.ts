/** Limits and keys of the command output's resize handle. */
export const OUT_MIN = 16
const MAX = 640, STEP = 16
/** 640px or 60% of the window, and never past the end of the output: there is nothing more to show. */
export const outMax = (windowHeight: number, content: number): number => Math.max(OUT_MIN, Math.min(MAX, Math.floor(windowHeight * 0.6), Math.ceil(content)))
export const outClamp = (px: number, max: number): number => Math.round(Math.max(OUT_MIN, Math.min(max, px)))
/** The height a key asks for from `now`; null = the default height, undefined = not one of the handle's keys. */
export function outKey(key: string, now: number, max: number): number | null | undefined {
  switch (key) {
    case 'ArrowUp': return outClamp(now - STEP, max)
    case 'ArrowDown': return outClamp(now + STEP, max)
    case 'Home': return OUT_MIN
    case 'End': return max
    case 'Enter': return null
    default: return undefined
  }
}
