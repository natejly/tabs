/** Device toolbar presets (CSS size only, not the user agent), as T3's device toolbar. Width x height in portrait. */
export const DEVICES: { name: string; w: number; h: number }[] = [
  { name: 'iPhone SE', w: 375, h: 667 }, { name: 'iPhone 15', w: 393, h: 852 }, { name: 'iPhone 15 Pro Max', w: 430, h: 932 },
  { name: 'Pixel 8', w: 412, h: 915 }, { name: 'Galaxy S23', w: 360, h: 780 }, { name: 'iPad Mini', w: 768, h: 1024 },
  { name: 'iPad Pro 11"', w: 834, h: 1194 }, { name: 'iPad Pro 12.9"', w: 1024, h: 1366 }, { name: 'Surface Pro 7', w: 912, h: 1368 },
  { name: 'iPhone 12 mini', w: 375, h: 812 }, { name: 'iPhone 14 Plus', w: 428, h: 926 }, { name: 'iPhone 16 Pro', w: 402, h: 874 },
  { name: 'Pixel 5', w: 393, h: 851 }, { name: 'Galaxy S8', w: 360, h: 740 }, { name: 'iPad Air', w: 820, h: 1180 },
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
/** Arrow keys on the grip resize by 10 CSS px, 50 with Shift (T3). Null for any other key. */
export function nudge(s: DeviceSize, key: string, shift: boolean): DeviceSize | null {
  const d = shift ? 50 : 10
  const by = key === 'ArrowRight' ? [d, 0] : key === 'ArrowLeft' ? [-d, 0] : key === 'ArrowDown' ? [0, d] : key === 'ArrowUp' ? [0, -d] : null
  return by ? clampSize(s.w + by[0]!, s.h + by[1]!) : null
}
/** With the aspect-ratio lock on, a new width or height drags the other side along so w/h stays at `ratio` (still inside the limits). */
export function lockedSize(ratio: number, w: number, h: number, changed: 'w' | 'h'): DeviceSize {
  if (!(ratio > 0) || !Number.isFinite(ratio)) return clampSize(w, h)
  const a = changed === 'w' ? clampSize(w, w / ratio) : clampSize(h * ratio, h)
  return a.w / a.h > ratio * 1.02 || a.w / a.h < ratio / 1.02 ? clampSize(a.w, a.w / ratio) : a // a clamped side keeps the ratio by pulling the other in
}
/** The device a setting names ("fill" or a preset name); null means Fill. */
export const deviceByName = (name: string | undefined): DeviceSize | null => { const d = DEVICES.find((x) => x.name === name); return d ? { w: d.w, h: d.h } : null }
