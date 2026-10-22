import { useEffect, useState } from 'react'
import { codeApi } from '../../lib/code/api'
import { patchLineClass } from '../../lib/plugins'
import { Banner } from '../../ui'
import { usePoll } from './hooks'

const STATUS = { A: ['Added', 'ok'], M: ['Modified', 'info'], D: ['Deleted', 'bad'], '?': ['New', 'ok'] } as const
const lineClass = (l: string) => (l.startsWith('@@') ? 'diff chg' : patchLineClass(l))

/** Changed files on the left, the unified patch of the selected one on the right. */
export function DiffView({ id }: { id: string }) {
  const { data, err, reload } = usePoll(() => codeApi.diff(id), null, id)
  const [sel, setSel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (data && !data.some((f) => f.path === sel)) setSel(data[0]?.path ?? null) }, [data, sel])
  const refresh = async () => { setBusy(true); await reload(); setBusy(false) }
  const file = data?.find((f) => f.path === sel)
  return (
    <div className="code-diff-wrap">
      <div className="row gap">
        <span className="hint grow">{data ? `${data.length} changed ${data.length === 1 ? 'file' : 'files'}` : ''}</span>
        <button type="button" className="btn sm" disabled={busy} aria-busy={busy} onClick={() => void refresh()}>Refresh</button>
      </div>
      {err && <Banner kind="error">{err}</Banner>}
      {data && data.length === 0 && <p className="hint">No changes yet.</p>}
      {data && data.length > 0 && (
        <div className="code-diff">
          <ul className="code-files" aria-label="Changed files">
            {data.map((f) => (
              <li key={f.path}>
                <button type="button" className={f.path === sel ? 'on' : ''} aria-pressed={f.path === sel} onClick={() => setSel(f.path)}>
                  <span className={`badge ${STATUS[f.status][1]}`}>{f.status}</span><span className="truncate" title={f.path}>{f.path}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="code-patch">
            {file?.binary ? <p className="hint pad">Binary file. No preview.</p>
              : file?.patch ? <pre className="diff-pre">{file.patch.split('\n').map((l, i) => <span key={i} className={lineClass(l)}>{l || ' '}</span>)}</pre>
              : <p className="hint pad">{file ? `${STATUS[file.status][0]}, no patch to show.` : ''}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
