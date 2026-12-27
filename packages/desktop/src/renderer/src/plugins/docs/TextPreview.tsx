import { useMemo, useState } from 'react'
import { CodeBlock } from '../../components/Markdown'
import type { Embeds } from '../../components/MdEmbed'
import { parseCsv } from '@boathouse/protocol/csv'
import { isBigFile } from '../../lib/fileview'
import { Button, SegmentedControl } from '../../ui'
import { FileBody } from './FileBody'
import { t } from '../../../../shared/i18n'

const extOf = (n: string) => /\.([a-z0-9]+)$/i.exec(n)?.[1]?.toLowerCase() ?? ''
const LANG: Record<string, string> = { mjs: 'javascript', htm: 'html', yml: 'yaml', xml: 'xml', log: '', ini: '', toml: '', h: '', cc: '', hpp: '', cpp: '' }
/** The note the server puts after text it cut: the original is kept whole, and Load anyway reads all of it. */
export const isCut = (text: string): boolean => text.includes('; the full file is attached]')
const ROWS = 5000
const PAGE_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>body{font:14px/1.5 system-ui,sans-serif;margin:1em}</style>`

/**
 * A text original, shown the way it reads best: Markdown rendered or raw, HTML as a script-less page or source, CSV and TSV as a table or source, code and JSON highlighted.
 * Past the size the server keeps in the message, Load anyway reads the whole original from the blob.
 */
export function TextPreview({ name, text, markdown, embeds, onLoadAll }: { name: string; text: string; markdown: boolean; embeds?: Embeds; onLoadAll?: () => Promise<void> }) {
  const ext = extOf(name)
  const kind: 'md' | 'html' | 'table' | 'code' | 'plain' = markdown ? 'md' : ext === 'html' || ext === 'htm' ? 'html' : ext === 'csv' || ext === 'tsv' ? 'table' : ext && ext !== 'txt' ? 'code' : 'plain'
  const [source, setSource] = useState(false), [loading, setLoading] = useState(false), [failed, setFailed] = useState(false)
  const rows = useMemo(() => (kind === 'table' && !source ? parseCsv(text, ext === 'tsv' ? '\t' : ',').slice(0, ROWS + 1) : []), [kind, source, text, ext])
  const toggle = kind === 'md' || kind === 'html' || kind === 'table'
  const body = kind === 'md' && !source ? <FileBody text={text} markdown embeds={embeds} />
    : kind === 'html' && !source ? <iframe className="inspect-frame" title={name} sandbox="" srcDoc={PAGE_CSP + text} />
    : kind === 'table' && !source ? (
      <table className="inspect-table">
        <thead><tr>{(rows[0] ?? []).map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>{rows.slice(1, ROWS).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>)
    : kind !== 'plain' && !isBigFile(text) ? <CodeBlock lang={kind === 'md' ? 'text' : kind === 'html' ? 'html' : kind === 'table' ? '' : (LANG[ext] ?? ext)} code={text} plain />
    : <FileBody text={text} markdown={false} />
  return (
    <div className="text-preview">
      {(toggle || (onLoadAll && isCut(text))) && (
        <div className="text-preview-bar">
          {toggle && <SegmentedControl label={t('View')} value={source ? 'source' : 'view'} options={[{ value: 'view', label: kind === 'table' ? 'Table' : 'Rendered' }, { value: 'source', label: t('Source') }]} onChange={(v) => setSource(v === 'source')} />}
          {onLoadAll && isCut(text) && (
            <>
              <span className="hint">{failed ? t('Could not load the whole file.') : t('Showing only the start of this large file.')}</span>
              <Button size="sm" variant="ghost" disabled={loading} onClick={() => { setLoading(true); setFailed(false); onLoadAll().catch(() => setFailed(true)).finally(() => setLoading(false)) }}>{t('Load anyway')}</Button>
            </>
          )}
        </div>
      )}
      <div className="text-preview-body">{body}</div>
    </div>
  )
}
