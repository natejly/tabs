/** Sidebar Bot sizes, defined once (1.25x the old 38/46). The CSS reads them as --rail-av / --rail-folder-av. */
export const RAIL_AV = 48
export const RAIL_FOLDER_AV = 58

if (typeof document !== 'undefined') {
  const s = document.documentElement.style
  s.setProperty('--rail-av', `${RAIL_AV}px`)
  s.setProperty('--rail-folder-av', `${RAIL_FOLDER_AV}px`)
}
