import type { CodeDiffFile } from '@boathouse/protocol'
import { useMemo } from 'react'
import { Banner, Skeleton } from '../../ui'
import { usePoll } from '../coding/hooks'
import { codeApi } from './api'
import { parsePatch, statusWord } from './diffModel'

function FileDiff({ f, open }: { f: CodeDiffFile; open: boolean }) {
  const p = useMemo(() => parsePatch(f.patch), [f.patch])
  return (
    <details className="cd-file" open={open}>
      <summary><span className="truncate cd-path" title={f.path}>{f.path}</span><span className="hint">{statusWord(f.status)}</span>{!f.binary && !f.error && <span className="cd-count"><span className="cd-a">+{p.add}</span> <span className="cd-d">−{p.del}</span></span>}</summary>
      {f.error ? <p className="error-text">{f.error}</p>
        : f.binary ? <p className="hint pad">Binary file.</p>
        : p.lines.length === 0 ? <p className="hint pad">No textual changes.</p>
        : <pre className="cd-patch" tabIndex={0}>{p.lines.map((l, i) => <div key={i} className={`cd-line ${l.kind}`}>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}{l.text}</div>)}{p.cut && <div className="cd-line meta">… more lines not shown</div>}</pre>}
    </details>
  )
}

/** A task's full diff, read-only, in the side viewer: file list with counts, each file's patch under it. */
export function CodeDiff({ id }: { id: string }) {
  const { data, err, reload } = usePoll(() => codeApi.diff(id), null, id)
  if (err) return <div className="code-page"><Banner kind="error" onRetry={() => void reload()}>{err}</Banner></div>
  if (!data) return <div className="code-page"><Skeleton lines={4} /></div>
  return (
    <div className="code-page cd" aria-label="Diff">
      <p className="hint">{data.files.length === 0 ? `No changes against ${data.base}.` : `${data.files.length} ${data.files.length === 1 ? 'file' : 'files'} against ${data.base}`}</p>
      <div className="cd-files">{data.files.map((f, i) => <FileDiff key={f.path} f={f} open={i === 0 || data.files.length <= 3} />)}</div>
    </div>
  )
}
