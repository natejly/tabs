/** Zoom for the canvas surface: the frame is laid out at 1/z of the area and scaled by z, so it always fills the area exactly. */
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const
export const ZOOM_MIN = ZOOM_STEPS[0]
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1]!
/** A canvas is responsive HTML, so 100% already fits the width; Fit goes back to it. */
export const ZOOM_FIT = 1
const EPS = 1e-6

export const zoomIn = (z: number): number => ZOOM_STEPS.find((s) => s > z + EPS) ?? ZOOM_MAX
export const zoomOut = (z: number): number => [...ZOOM_STEPS].reverse().find((s) => s < z - EPS) ?? ZOOM_MIN
export const zoomPct = (z: number): string => `${Math.round(z * 100)}%`
/** Inline style for the frame at zoom z. */
export const zoomStyle = (z: number) => ({ width: `${100 / z}%`, height: `${100 / z}%`, transform: `scale(${z})`, transformOrigin: '0 0' })
