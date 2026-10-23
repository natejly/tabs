import type { CodeMergeJob } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../api'
import { codeApi } from '../../lib/code/api'
import { mergeBadge } from '../../lib/code/text'
import { Banner } from '../../ui'
import { usePoll, useVisible } from './hooks'

/** QA-and-merge jobs, newest first. */
export function MergeQueue() {
  const { data, err, reload } = usePoll(codeApi.merges, useVisible() ? 3000 : null)
  const [actErr, setActErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => { setActErr(null); try { await fn(); await reload() } catch (e) { setActErr(errText(e)) } }
  if (!data) return err ? <Banner kind="error" onRetry={() => void reload()}>{err}</Banner> : <p className="hint">Loading…</p>
  if (data.length === 0) return <p className="hint">Nothing queued. Open a session and use Queue merge or Run QA.</p>
  return (
    <div className="stack gap-3">
      {actErr && <p className="error-text" role="alert">{actErr}</p>}
      <ul className="code-list">
        {[...data].sort((a, b) => b.createdAt - a.createdAt).map((j) => <JobRow key={j.id} j={j} run={run} />)}
      </ul>
    </div>
  )
}

export function JobRow({ j, run }: { j: CodeMergeJob; run(fn: () => Promise<unknown>): Promise<void> }) {
  return (
    <li className="code-row col">
      <div className="row gap">
        <strong className="grow truncate">{j.branch}</strong>
        <span className="badge">{j.mode === 'qa' ? 'QA only' : 'QA and merge'}</span>
        <span className={`badge ${mergeBadge(j.state)}`}>{j.state}</span>
        {j.qaExit !== undefined && <span className={`badge ${j.qaExit === 0 ? 'ok' : 'bad'}`}>QA exit {j.qaExit}</span>}
        {j.state === 'merged' && <button type="button" className="btn sm primary" onClick={() => void run(() => codeApi.push(j.id))}>Push</button>}
        {j.state === 'queued' && <button type="button" className="btn sm danger" onClick={() => void run(() => codeApi.removeMerge(j.id))}>Remove</button>}
      </div>
      {j.mergedInto && <span className="hint">Merged into {j.mergedInto}{j.pushedAt ? ' and pushed' : ''}</span>}
      {j.error && <span className={j.state === 'conflict' ? 'warn-text pre-wrap' : 'error-text pre-wrap'}>{j.state === 'conflict' ? `Conflicts: ${j.error}` : j.error}</span>}
      {j.qaTail && <details className="code-drawer"><summary>Output{j.qaCommand ? ` · ${j.qaCommand}` : ''}</summary><pre>{j.qaTail}</pre></details>}
    </li>
  )
}
