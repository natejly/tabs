import { useMemo, useState } from 'react'
import { parseCsv } from '../../lib/csv'
import { Button } from '../../ui'

const MAX_ROWS = 1000
const NUM = /^-?[\d,]*\.?\d+%?$/

/** A .csv as a table (first row = header) with a toggle back to the raw text. Small files only: the viewer sends big ones to the chunked text view. */
export function CsvView({ text, delim = ',' }: { text: string; delim?: string }) {
  const [src, setSrc] = useState(false)
  const rows = useMemo(() => parseCsv(text, delim), [text, delim])
  const [head = [], ...body] = rows
  const cols = Math.max(1, ...rows.map((r) => r.length))
  const shown = body.slice(0, MAX_ROWS)
  return (
    <div className="csv-view">
      <div className="csv-bar">
        <span className="hint tnum">{body.length} row{body.length === 1 ? '' : 's'}, {cols} column{cols === 1 ? '' : 's'}</span>
        <Button type="button" onClick={() => setSrc((v) => !v)} variant="ghost" size="sm">{src ? 'View table' : 'View source'}</Button>
      </div>
      {src ? <pre className="viewer-source">{text}</pre> : (
        <div className="csv-scroll">
          <table className="csv-table">
            <thead><tr>{Array.from({ length: cols }, (_, c) => <th key={c} scope="col">{head[c]}</th>)}</tr></thead>
            <tbody>
              {shown.map((r, i) => <tr key={i}>{Array.from({ length: cols }, (_, c) => <td key={c} className={NUM.test(r[c] ?? '') ? 'num' : undefined}>{r[c]}</td>)}</tr>)}
            </tbody>
          </table>
          {body.length > MAX_ROWS && <p className="hint pad">Showing the first {MAX_ROWS} of {body.length} rows. View source for the rest.</p>}
        </div>
      )}
    </div>
  )
}
