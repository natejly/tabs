// Page zoom maths shared by main (keys, wheel, saved levels) and the renderer (Settings list, address-bar chip). Pure.
/** Chrome's zoom list, in percent: 25..500 with the 110/125/150/175 steps. Electron's zoom level is log base 1.2 of the factor. */
export const ZOOM_PERCENTS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500]
export const levelPercent = (level: number): number => Math.round(Math.pow(1.2, level) * 100)
export const percentLevel = (percent: number): number => Math.log(percent / 100) / Math.log(1.2)
/** The next Chrome step above (dir 1) or below (-1) `percent`; a percent between steps snaps to the neighbour in that direction, the ends stay put. */
export const stepPercent = (percent: number, dir: 1 | -1): number =>
  (dir > 0 ? ZOOM_PERCENTS.find((p) => p > percent) : [...ZOOM_PERCENTS].reverse().find((p) => p < percent)) ?? ZOOM_PERCENTS[dir > 0 ? ZOOM_PERCENTS.length - 1 : 0]!

/** Page zoom keys (the caller has already checked ⌘/Ctrl is down and Alt is not): `=`/`+` in, `-`/`_` out, `0` back to `reset` (the default zoom, level 0 = 100%). Returns the new zoom level, or null when the key is not a zoom key. */
export function zoomedLevel(key: string, level: number, reset = 0): number | null {
  if (key === '0') return reset
  const d = key === '=' || key === '+' ? 1 : key === '-' || key === '_' ? -1 : 0
  return d ? percentLevel(stepPercent(levelPercent(level), d)) : null
}
