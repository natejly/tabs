/** Device toolbar presets (CSS size only, not the user agent), as T3's device toolbar. Width x height in portrait. */
export const DEVICES: { name: string; w: number; h: number }[] = [
  { name: 'iPhone SE', w: 375, h: 667 }, { name: 'iPhone 15', w: 393, h: 852 }, { name: 'iPhone 15 Pro Max', w: 430, h: 932 },
  { name: 'Pixel 8', w: 412, h: 915 }, { name: 'Galaxy S23', w: 360, h: 780 }, { name: 'iPad Mini', w: 768, h: 1024 },
  { name: 'iPad Pro 11"', w: 834, h: 1194 }, { name: 'iPad Pro 12.9"', w: 1024, h: 1366 }, { name: 'Surface Pro 7', w: 912, h: 1368 },
  { name: 'Laptop', w: 1280, h: 800 }, { name: 'Desktop', w: 1920, h: 1080 },
]
export const MIN_SIDE = 240, MAX_W = 3840, MAX_H = 2160
export type DeviceSize = { w: number; h: number }
/** Keeps a typed or dragged size inside the limits (240 to 3840 wide, 240 to 2160 tall). */
export const clampSize = (w: number, h: number): DeviceSize => ({
  w: Math.min(MAX_W, Math.max(MIN_SIDE, Math.round(Number.isFinite(w) ? w : MIN_SIDE))),
  h: Math.min(MAX_H, Math.max(MIN_SIDE, Math.round(Number.isFinite(h) ? h : MIN_SIDE))),
})
export const rotate = (s: DeviceSize): DeviceSize => clampSize(s.h, s.w)
export const APPEARANCES = ['system', 'light', 'dark'] as const
export type Appearance = (typeof APPEARANCES)[number]
