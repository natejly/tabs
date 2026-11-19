import { useCallback, useEffect, useState } from 'react'
import type { CodeReviewFacts, CodeReviewFile, CodeReviewFlag, CodeReviewNarrative } from '@boathouse/protocol'
import { errText } from '../../../api'
import { formatUsd } from '../../../lib/format'
import { Banner, Button, EmptyState, Skeleton } from '../../../ui'
import type { TabCtx } from './index'
import { reviewApi } from './viewApi'
import './review.css'

const FLAG: Record<CodeReviewFlag, string> = { auth: 'auth', policy: 'policy', migration: 'migration', secrets: 'secrets', ci: 'CI', lockfile: 'lockfile', scripts: 'package scripts' }
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const Counts = ({ add, del }: { add: number; del: number }) => <span className="rg-n tnum"><span className="rg-a">+{add}</span> <span className="rg-d">−{del}</span></span>

function FileRow({ f }: { f: CodeReviewFile }) {
  return (
    <li className="rg-file" data-testid="review-file">
      <span className={`rg-st st-${f.status}`} aria-hidden="true">{f.status === '?' ? 'U' : f.status}</span>
      <span className="truncate rg-path" title={f.path}>{f.path}</span>
      {f.test && <span className="rg-tag test">test</span>}
      {f.flags.map((x) => <span key={x} className="rg-tag risk" data-flag={x}>{FLAG[x]}</span>)}
      {f.unplanned && <span className="rg-tag plan" title="The plan does not mention this file">not in plan</span>}
      <Counts add={f.add} del={f.del} />
    </li>
  )
}

function Narrative({ n, facts }: { n: CodeReviewNarrative; facts: CodeReviewFacts }) {
  const byPath = new Map(facts.files.map((f) => [f.path, f]))
  return (
    <section className="rg-sec" data-testid="review-narrative" aria-label="Written guide">
      <h3>Written guide</h3>
      <p className="rg-sum">{n.summary}</p>
      {n.order.length > 0 && <><h4>Suggested reading order</h4><ol className="rg-order">{n.order.map((p) => <li key={p}><span className="mono truncate" title={p}>{p}</span>{byPath.get(p)?.flags.length ? <span className="rg-tag risk">{byPath.get(p)!.flags.map((x) => FLAG[x]).join(', ')}</span> : null}</li>)}</ol></>}
      {n.checks.length > 0 && <><h4>Things to check</h4><ul className="rg-checks">{n.checks.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
      <p className="hint rg-meta" data-testid="review-meta">Written by {n.model} · {n.costUsd === undefined ? 'cost not reported' : n.costUsd === 0 ? 'no per-call charge' : formatUsd(n.costUsd)} · from the measured facts and a redacted diff. The agent's own words were treated as claims.</p>
    </section>
  )
}

/** Review guide view of the coding tab (docs/coding-orchestration.md row 23): facts measured from git, then an optional model narrative the owner asks for. Nothing here calls a model until "Write guide" is pressed. */
export default function ReviewGuide({ session }: TabCtx) {
  const id = session.id
  const [facts, setFacts] = useState<CodeReviewFacts | null>(null)
  const [narrative, setNarrative] = useState<CodeReviewNarrative | undefined>()
  const [err, setErr] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(async () => {
    setErr(null)
    try { const r = await reviewApi.get(id); setFacts(r.facts); setNarrative(r.narrative) } catch (e) { setErr(errText(e)) }
  }, [id])
  useEffect(() => { setFacts(null); setNarrative(undefined); void load() }, [load])
  const write = async () => {
    setWriting(true); setMsg(null)
    try { const r = await reviewApi.write(id); setFacts(r.facts); setNarrative(r.narrative) } catch (e) { setMsg(errText(e)) } finally { setWriting(false) }
  }
  if (err) return <div className="rg"><div className="rg-pad"><Banner kind="error" onRetry={() => void load()}>{err}</Banner></div></div>
  if (!facts) return <div className="rg"><div className="rg-pad"><Skeleton lines={5} /></div></div>
  const risky = facts.files.filter((f) => f.flags.length)
  const empty = facts.files.length === 0 && facts.commits.length === 0
  return (
    <div className="rg" data-testid="code-review">
      <div className="rg-bar">
        <strong className="truncate">Review guide</strong>
        <span className="hint truncate">{facts.branch ?? session.title}{facts.base ? ` against ${facts.base}` : ''}</span>
        <span className="grow" />
        <Button size="sm" variant="ghost" icon="redo" aria-label="Measure again" onClick={() => void load()} />
        <Button size="sm" variant="primary" loading={writing} disabled={empty || writing} onClick={() => void write()}>{narrative ? 'Write again' : 'Write guide'}</Button>
      </div>
      <div className="rg-body">
        {msg && <Banner kind="error">{msg}</Banner>}
        {empty ? <EmptyState title="Nothing to review yet" desc={facts.note ?? 'No changes against the base.'} /> : <>
          {facts.note && <p className="hint">{facts.note}</p>}
          <p className="rg-lead" data-testid="review-totals">{plural(facts.commits.length + facts.commitsMore, 'commit')} · {plural(facts.files.length + facts.filesMore, 'file')} <Counts add={facts.add} del={facts.del} /> · {facts.tests.length ? `${plural(facts.tests.length, 'test file')} changed` : 'no test files changed'}</p>
          {!narrative && <p className="hint">Measured from git. Press Write guide for a short narrative from your Bot's model; nothing is sent until you do.</p>}
          {narrative && <Narrative n={narrative} facts={facts} />}
          {(risky.length > 0 || facts.unplanned?.length) ? <section className="rg-sec" data-testid="review-risky" aria-label="Look closely">
            <h3>Look closely</h3>
            <ul className="rg-list">{risky.map((f) => <li key={f.path}><span className="truncate rg-path" title={f.path}>{f.path}</span>{f.flags.map((x) => <span key={x} className="rg-tag risk" data-flag={x}>{FLAG[x]}</span>)}</li>)}</ul>
            {facts.unplanned && facts.unplanned.length > 0 && <p className="hint rg-plan" data-testid="review-unplanned">Changed but not in the plan: {facts.unplanned.slice(0, 8).join(', ')}{facts.unplanned.length > 8 ? ` and ${facts.unplanned.length - 8} more` : ''}</p>}
          </section> : null}
          <section className="rg-sec" aria-label="Commits">
            <h3>Commits</h3>
            <ul className="rg-list">{facts.commits.map((c) => <li key={c.sha}><span className="mono rg-sha">{c.sha}</span><span className="truncate">{c.subject}</span></li>)}</ul>
            {facts.commitsMore > 0 && <p className="hint">and {facts.commitsMore} more</p>}
            {facts.commits.length === 0 && <p className="hint">Nothing is committed yet; the files below are uncommitted.</p>}
          </section>
          <section className="rg-sec" aria-label="Files by area">
            <h3>Files by area</h3>
            {facts.areas.map((a) => (
              <div key={a.name} className="rg-area" data-testid="review-area">
                <div className="rg-ah"><strong className="truncate">{a.name}</strong><span className="hint">{plural(a.files, 'file')}</span><Counts add={a.add} del={a.del} /></div>
                <ul className="rg-files">{facts.files.filter((f) => f.area === a.name).map((f) => <FileRow key={f.path} f={f} />)}</ul>
              </div>
            ))}
            {facts.filesMore > 0 && <p className="hint">and {facts.filesMore} more files not listed</p>}
          </section>
        </>}
      </div>
    </div>
  )
}
