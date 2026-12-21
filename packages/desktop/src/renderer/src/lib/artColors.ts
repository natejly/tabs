// Literal colours that cannot be a CSS variable because they are drawn into a canvas, an SVG data URI, a spreadsheet theme default or a colour input's value (NM-007).
// This file is on the G-04 allowlist beside tokens-art.css; everything else in the renderer takes a `var(--token)` or imports a name from here.
export const WHITE = '#ffffff'
export const BLACK = '#000000'
export const INK_0 = '#0b0b10' // near-black ink on bright brand and bot colours
export const INK_APP = '#0b0d18' // text on the light accent fill
export const CLAUDE = '#d97757' // Claude's mark
export const SHEET_GRID = '#d4d4d4' // spreadsheet grid lines (Sheets' own)
export const SHEET_BAR = '#638ec6' // the default data-bar colour of a conditional format
export const CREW_INK = '#111116'
export const CREW_EX = '#ff5a5a'
export const USAGE_OTHER = '#8c8ca0' // the "other" slice of the usage chart
export const BEAN_LIGHT = '#f7f5ee'
export const BEAN_DARK = '#1b1d22'
export const REC_CURSOR = '#1e6eff' // the Bot cursor drawn into a recording
export const SAMPLE_BOT = '#e5484d' // a sample Bot colour in the chat-states gallery
export const FIXTURE_BOT = '#7c6cf0' // the gallery's fixture Bot colour
export const MOCK_A = '#4a56d6'
export const MOCK_B = '#4cc38a'
