/** RFC 4180 rows: quoted fields may hold the delimiter, newlines and "" escapes. Short, forgiving (a stray quote ends up in the cell), no type guessing. */
export function parseCsv(text: string, delim = ','): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  const end = () => { row.push(cell); cell = '' }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c
    } else if (c === '"' && cell === '') q = true
    else if (c === delim) end()
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; end(); rows.push(row); row = [] }
    else cell += c
  }
  if (cell !== '' || row.length) { end(); rows.push(row) }
  return rows
}
