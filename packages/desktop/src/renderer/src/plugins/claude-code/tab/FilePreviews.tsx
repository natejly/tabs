import { lazy, Suspense, useCallback, useMemo } from 'react'
import { Skeleton } from '../../../ui'
import { delimited, TABLE_COLS, TABLE_ROWS } from './delimited'
import { viewApi } from './viewApi'
import { t } from '../../../../../shared/i18n'

const PdfView = lazy(() => import('../../docs/PdfView'))
const InspectView = lazy(() => import('../../docs/InspectView'))
const wait = <div className="fv-note"><Skeleton lines={6} /></div>

/** What the Files view draws itself for a name: a PDF, a delimited table (with its source), or a ZIP listing. */
export const previewKind = (name: string): 'pdf' | 'table' | 'zip' | null => (/\.pdf$/i.test(name) ? 'pdf' : /\.(csv|tsv)$/i.test(name) ? 'table' : /\.zip$/i.test(name) ? 'zip' : null)

/** `stamp` changes when the file does, so the pages are drawn again. */
export function PdfFile({ sessionId, path, stamp }: { sessionId: string; path: string; stamp: string }) {
  const load = useCallback(() => viewApi.download(sessionId, path).then((b) => b.arrayBuffer()), [sessionId, path, stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="fv-doc" data-testid="files-pdf"><Suspense fallback={wait}><PdfView load={load} text="" /></Suspense></div>
}

/** The Library's archive viewer over the session's file: the server lists it and reads one entry at a time, within its limits; nothing is unpacked to disk. */
export function ZipFile({ sessionId, path, stamp }: { sessionId: string; path: string; stamp: string }) {
  return <div className="fv-doc" data-testid="files-zip"><Suspense fallback={wait}><InspectView key={stamp} kind="archive" base={viewApi.zipBase(sessionId, path)} name={path} load={() => Promise.resolve(new ArrayBuffer(0))} /></Suspense></div>
}

export function TableFile({ name, text }: { name: string; text: string }) {
  const { rows, more } = useMemo(() => delimited(text, /\.tsv$/i.test(name) ? '\t' : ','), [name, text])
  const [head = [], ...body] = rows
  if (!rows.length) return <p className="hint fv-note">{t('Empty file.')}</p>
  return (
    <div className="fv-doc fv-table" data-testid="files-table">
      <table className="inspect-table">
        <thead><tr>{head.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
      {more && <p className="hint fv-note">{t('Showing at most {rows} rows and {cols} columns. Source has the rest.', { rows: TABLE_ROWS, cols: TABLE_COLS })}</p>}
    </div>
  )
}
