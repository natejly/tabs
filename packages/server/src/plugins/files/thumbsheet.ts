import * as XLSX from 'xlsx'

export const SHEETS = new Set(['xlsx', 'xls', 'ods'])
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const letter = (n: number) => String.fromCharCode(65 + n)
const MAX_BYTES = 20 * 1024 * 1024

/**
 * The top-left of a workbook's first sheet drawn as a spreadsheet (column letters, row numbers, gridlines) at the Library card's 4:3, in the cells' own display text.
 * Undefined when the file cannot be read or has no cells: the caller then falls back to LibreOffice or Quick Look.
 */
export function sheetSvg(bytes: Buffer): string | undefined {
  if (bytes.length > MAX_BYTES) return undefined
  let grid: string[][], numeric: boolean[][]
  try {
    const wb = XLSX.read(bytes, { type: 'buffer', sheetRows: 12, cellDates: true })
    const ws = wb.Sheets[wb.SheetNames[0] ?? '']
    if (!ws) return undefined
    const range = XLSX.utils.decode_range(ws['!ref'] ?? 'A1')
    grid = []; numeric = []
    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 7); r++) {
      const row: string[] = [], num: boolean[] = []
      for (let c = range.s.c; c <= Math.min(range.e.c, range.s.c + 4); c++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined
        row.push(cell ? (cell.w ?? String(cell.v ?? '')) : '')
        num.push(cell?.t === 'n')
      }
      grid.push(row); numeric.push(num)
    }
    if (!grid.some((r) => r.some(Boolean))) return undefined
  } catch { return undefined }
  const W = 256, H = 192, gut = 20, head = 18, rh = 21
  // Column widths follow the longest text; only whole columns are drawn (no half-cut cell text), then they stretch to fill the card.
  const all = Array.from({ length: Math.max(...grid.map((r) => r.length)) }, (_, c) => Math.min(96, Math.max(38, Math.max(...grid.map((r) => (r[c] ?? '').length)) * 6 + 12)))
  let fit = 0, used = 0
  while (fit < all.length && (fit === 0 || used + all[fit]! <= W - gut)) used += all[fit++]!
  const cols = fit, want = all.slice(0, fit)
  const k = (W - gut) / want.reduce((a, b) => a + b, 0)
  const wd = want.map((w) => (k > 1 ? w * k : w))
  const xs = wd.reduce<number[]>((a, w, i) => [...a, (a[i] ?? gut) + w], [gut])
  const bold = grid[0]!.every((c, i) => !c || !numeric[0]![i]) && grid[0]!.some(Boolean)
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/><rect width="${W}" height="${head}" fill="#f1efe9"/><rect width="${gut}" height="${H}" fill="#f1efe9"/>`
  for (let c = 0; c < cols; c++) out += `<text x="${(xs[c]! + xs[c + 1]!) / 2}" y="12.5" text-anchor="middle" font-size="9" fill="#777">${letter(c)}</text>`
  const ROWS = Math.floor((H - head) / rh) // blank rows keep the grid running to the card's edge
  for (let r = 0; r < ROWS; r++) {
    const row = grid[r] ?? []
    const y = head + r * rh
    out += `<text x="${gut / 2}" y="${y + 14}" text-anchor="middle" font-size="9" fill="#777">${r + 1}</text>`
    row.forEach((cell, c) => {
      if (!cell) return
      const num = numeric[r]?.[c]
      out += `<text x="${num ? xs[c + 1]! - 5 : xs[c]! + 5}" y="${y + 14}" text-anchor="${num ? 'end' : 'start'}" font-size="10.5" fill="#222"${bold && r === 0 ? ' font-weight="700"' : ''} xml:space="preserve">${esc(cell.slice(0, Math.floor((wd[c]! - 8) / 6)))}</text>`
    })
  }
  const bottom = H
  out += `<g stroke="#d9d6cc" stroke-width="1">`
  for (let r = 0; r <= ROWS; r++) out += `<line x1="0" y1="${head + r * rh}" x2="${W}" y2="${head + r * rh}"/>`
  out += `<line x1="0" y1="${head}" x2="${W}" y2="${head}"/>`
  for (const x of [0, ...xs]) out += `<line x1="${x}" y1="0" x2="${x}" y2="${Math.min(H, bottom)}"/>`
  out += `</g></svg>`
  return out
}
