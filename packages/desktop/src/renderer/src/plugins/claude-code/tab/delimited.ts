export const TABLE_ROWS = 2000
export const TABLE_COLS = 100

/** CSV (RFC 4180 quoting) or TSV text to rows, bounded so a huge file cannot fill the page with cells. `more` = rows or columns were left out. */
export function delimited(text: string, sep: ',' | '\t'): { rows: string[][]; more: boolean } {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false, more = false
  const push = () => { if (row.length < TABLE_COLS) row.push(cell); else more = true; cell = '' }
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  let i = 0
  for (; i < s.length && rows.length < TABLE_ROWS; i++) {
    const c = s[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (s[i + 1] === '"') { cell += '"'; i++ }
      else quoted = false
    } else if (c === '"' && !cell && sep === ',') quoted = true
    else if (c === sep) push()
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; push(); rows.push(row); row = [] }
    else cell += c
  }
  if (rows.length < TABLE_ROWS && (cell || row.length)) { push(); rows.push(row) }
  return { rows, more: more || i < s.length }
}
