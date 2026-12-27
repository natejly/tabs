import { useMemo, useState } from 'react'
import { parseCsv } from '@boathouse/protocol/csv'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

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
        <span className="hint tnum">{t('{length} row{v1}, {cols} column{v3}', { length: body.length, v1: body.length === 1 ? '' : 's', cols, v3: cols === 1 ? '' : 's' })}</span>
        <Button type="button" onClick={() => setSrc((v) => !v)} variant="ghost" size="sm">{src ? t('View table') : t('View source')}</Button>
      </div>
      {src ? <pre className="viewer-source">{text}</pre> : (
        <div className="csv-scroll">
          <table className="csv-table">
            <thead><tr>{Array.from({ length: cols }, (_, c) => <th key={c} scope="col">{head[c]}</th>)}</tr></thead>
            <tbody>
              {shown.map((r, i) => <tr key={i}>{Array.from({ length: cols }, (_, c) => <td key={c} className={NUM.test(r[c] ?? '') ? 'num' : undefined}>{r[c]}</td>)}</tr>)}
            </tbody>
          </table>
          {body.length > MAX_ROWS && <p className="hint pad">{t('Showing the first {MAX_ROWS} of {length} rows. View source for the rest.', { MAX_ROWS, length: body.length })}</p>}
        </div>
      )}
    </div>
  )
}
