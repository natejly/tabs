import { useState } from 'react'
import { errText } from '../../api'
import { codeApi } from '../../lib/code/api'
import { mergeBadge, WAIT } from '../../lib/code/text'
import { usePoll } from './hooks'

/** The newest QA or merge job for this session, with the buttons that start one. */
export function TestsTab({ sessionId, active, blocked }: { sessionId: string; active: boolean; blocked: boolean }) {
  const { data, reload } = usePoll(codeApi.merges, active ? 1500 : null, sessionId)
  const [err, setErr] = useState<string | null>(null)
  const job = data?.filter((j) => j.sessionId === sessionId).sort((a, b) => b.createdAt - a.createdAt)[0]
  const pending = job?.state === 'queued' || job?.state === 'running'
  const run = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); await reload() } catch (e) { setErr(errText(e)) } }
  return (
    <div className="stack gap-3">
      <div className="row gap wrap">
        <button type="button" className="btn sm" disabled={pending || blocked} title={blocked ? WAIT : undefined} onClick={() => void run(() => codeApi.queueMerge(sessionId, 'qa'))}>Run QA</button>
        <button type="button" className="btn sm primary" disabled={pending || blocked} title={blocked ? WAIT : undefined} onClick={() => void run(() => codeApi.queueMerge(sessionId, 'merge'))}>QA and merge</button>
        {job?.state === 'merged' && <button type="button" className="btn sm" onClick={() => void run(() => codeApi.push(job.id))}>Push</button>}
      </div>
      {err && <p className="error-text" role="alert">{err}</p>}
      {data && !job && <p className="hint">No QA run yet for this session. Commit the work first; QA needs a clean tree.</p>}
      {job && (
        <div className="stack gap-1">
          <div className="row gap wrap">
            <span className="badge">{job.mode === 'qa' ? 'QA only' : 'QA and merge'}</span>
            <span className={`badge ${mergeBadge(job.state)}`}>{job.state}</span>
            {job.qaExit !== undefined && <span className={`badge ${job.qaExit === 0 ? 'ok' : 'bad'}`}>exit {job.qaExit}</span>}
            {job.mergedInto && <span className="hint">into {job.mergedInto}</span>}
          </div>
          {job.qaCommand && <code className="mono code-cmd">{job.qaCommand}</code>}
          {job.error && <p className={job.state === 'conflict' ? 'warn-text pre-wrap' : 'error-text pre-wrap'}>{job.error}</p>}
          {job.qaTail && <pre className="code-out">{job.qaTail}</pre>}
        </div>
      )}
    </div>
  )
}
