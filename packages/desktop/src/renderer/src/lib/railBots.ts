/** Sidebar Bot sizes, defined once. The mockup rail: 40px characters in 52px tiles (av + 12), crew folders 48px in 52px tiles. The CSS reads them as --rail-av / --rail-folder-av. */
export const RAIL_AV = 40
export const RAIL_FOLDER_AV = 48

if (typeof document !== 'undefined') {
  const s = document.documentElement.style
  s.setProperty('--rail-av', `${RAIL_AV}px`)
  s.setProperty('--rail-folder-av', `${RAIL_FOLDER_AV}px`)
}
