import { useCallback, useEffect, useMemo, useState } from 'react'
import { req, errText } from '../../api'
import { useApp } from '../../context'
import { registerTabKind, type TabViewProps } from '../../lib/tabKinds'
import { openItem } from '../../lib/stage'
import { Button, EmptyState, SegmentedControl, Select, Spinner, askConfirm } from '../../ui'
import './pulls.css'

interface Row { url: string; number: number; title: string; repo: string; author: string; draft: boolean; updatedAt: string; labels: string[] }
interface Detail extends Row {
  state: 'open' | 'merged' | 'closed'; body: string; base: string; head: string; checks: string; mergeable: string; decision: string; autoMerge: boolean
  reviewers: string[]; checkRuns: { name: string; state: string }[]; timeline: { at: string; who: string; kind: string; text: string }[]
}
type Method = 'merge' | 'squash' | 'rebase'
type Action = 'merge' | 'auto-merge' | 'ready' | 'draft' | 'close' | 'reopen' | 'update-branch'
interface View { name: string; section: 'review' | 'authored'; q: string }
const VIEWS = 'tabs.pulls.views'
const loadViews = (): View[] => { try { return JSON.parse(localStorage.getItem(VIEWS) || '[]') as View[] } catch { return [] } }
const METHODS: { value: Method; label: string }[] = [{ value: 'squash', label: 'Squash and merge' }, { value: 'merge', label: 'Create a merge commit' }, { value: 'rebase', label: 'Rebase and merge' }]

function PrDetail({ url, back, toast }: { url: string; back(): void; toast(m: string): void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [method, setMethod] = useState<Method>('squash')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => req<Detail>('GET', `/api/pulls/view?url=${encodeURIComponent(url)}`).then(setD).catch((e) => toast(errText(e))), [url, toast])
  useEffect(() => { void load() }, [load])
  const run = async (action: Action, ask?: string) => {
    if (ask && !(await askConfirm({ title: ask, confirmLabel: 'Yes', danger: action === 'close' }))) return
    setBusy(true)
    try { await req('POST', '/api/pulls/action', { url, action, method }); await load() } catch (e) { toast(errText(e)) } finally { setBusy(false) }
  }
  if (!d) return <Spinner />
  const open = d.state === 'open'
  return (
    <>
      <div className="pr-bar">
        <Button size="sm" variant="secondary" onClick={back}>Back</Button>
        <strong>{d.title} #{d.number}</strong>
        <span className="pr-meta">{d.repo} - {d.state}{d.draft ? ' (draft)' : ''} - checks {d.checks}{d.decision ? ` - ${d.decision}` : ''}{d.autoMerge ? ' - auto-merge on' : ''}</span>
      </div>
      {open && (
        <div className="pr-bar">
          <Select value={method} onChange={(v) => setMethod(v as Method)} options={METHODS} label="Merge method" />
          <Button size="sm" disabled={busy || d.draft} onClick={() => void run('merge', `Merge #${d.number} into ${d.base}?`)}>Merge</Button>
          <Button size="sm" variant="secondary" disabled={busy || d.draft || d.autoMerge} onClick={() => void run('auto-merge')}>Auto-merge</Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(d.draft ? 'ready' : 'draft')}>{d.draft ? 'Ready for review' : 'Convert to draft'}</Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run('update-branch')}>Update branch</Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run('close', `Close #${d.number}?`)}>Close</Button>
        </div>
      )}
      {d.state === 'closed' && <div className="pr-bar"><Button size="sm" variant="secondary" disabled={busy} onClick={() => void run('reopen')}>Reopen</Button></div>}
      <div className="pr-body">
        <div className="pr-meta">{d.head} into {d.base} - by {d.author}{d.reviewers.length ? ` - reviewers: ${d.reviewers.join(', ')}` : ''}{d.labels.length ? ` - labels: ${d.labels.join(', ')}` : ''}</div>
        {d.body && <div className="pr-desc">{d.body}</div>}
        {d.checkRuns.length > 0 && <div className="pr-tl"><strong>Checks</strong>{d.checkRuns.map((c, i) => <div key={i} className="pr-meta">{c.name}: {c.state || 'pending'}</div>)}</div>}
        <div className="pr-tl"><strong>Timeline</strong>{d.timeline.map((t, i) => <div key={i} className="pr-meta">{t.at.slice(0, 10)} {t.who} {t.kind}: {t.text}</div>)}</div>
      </div>
    </>
  )
}

/** Pull requests across repos (GitHub through gh): review requested and authored, saved views, a detail with owner-press actions. */
function PullsTab(_: TabViewProps) {
  const { toast } = useApp()
  const [data, setData] = useState<{ review: Row[]; authored: Row[] } | null>(null)
  const [err, setErr] = useState('')
  const [section, setSection] = useState<'review' | 'authored'>('review')
  const [q, setQ] = useState('')
  const [views, setViews] = useState(loadViews)
  const [open, setOpen] = useState('')
  const load = useCallback(() => { setErr(''); req<{ review: Row[]; authored: Row[] }>('GET', '/api/pulls').then(setData).catch((e) => setErr(errText(e))) }, [])
  useEffect(() => { void load() }, [load])
  const rows = useMemo(() => (data?.[section] ?? []).filter((r) => `${r.title} ${r.repo} ${r.author} ${r.labels.join(' ')}`.toLowerCase().includes(q.toLowerCase())), [data, section, q])
  const saveViews = (v: View[]) => { setViews(v); localStorage.setItem(VIEWS, JSON.stringify(v)) }
  return (
    <div className="pr" data-testid="pulls-page">
      {open ? <PrDetail url={open} back={() => { setOpen(''); load() }} toast={toast} /> : (
        <>
          <div className="pr-bar">
            <SegmentedControl label="Section" value={section} options={[{ value: 'review', label: 'Review requested' }, { value: 'authored', label: 'Authored' }]} onChange={setSection} />
            <input className="input" aria-label="Filter pull requests" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} />
            <Button size="sm" variant="secondary" onClick={load}>Refresh</Button>
            {views.length > 0 && <Select value="" onChange={(n) => { const v = views.find((x) => x.name === n); if (v) { setSection(v.section); setQ(v.q) } }} options={views.map((v) => ({ value: v.name, label: v.name }))} placeholder="Saved views" label="Saved views" />}
            <Button size="sm" variant="secondary" onClick={() => { const name = `${section === 'review' ? 'Review' : 'Authored'}${q ? `: ${q}` : ''}`; saveViews([...views.filter((v) => v.name !== name), { name, section, q }]) }}>Save view</Button>
          </div>
          <div className="pr-body">
            {err ? <EmptyState title="Could not read pull requests" desc={`${err}. This needs gh signed in on this computer.`} />
              : !data ? <Spinner />
              : rows.length === 0 ? <EmptyState title="No pull requests" desc="Nothing open matches." />
              : rows.map((r) => (
                <button key={r.url} className="pr-row" onClick={() => setOpen(r.url)}>
                  <span>{r.title}{r.draft ? ' (draft)' : ''}</span>
                  <span className="pr-meta">{r.repo} #{r.number} - {r.author}{r.labels.length ? ` - ${r.labels.join(', ')}` : ''}</span>
                </button>
              ))}
          </div>
        </>
      )}
    </div>
  )
}

export function PullsLauncher({ agentId }: { agentId?: string }) {
  if (!agentId) return null
  return (
    <section className="pane-section" aria-label="Pull requests" data-testid="bot-pulls">
      <h3 className="pane-title">Pull requests</h3>
      <p className="hint">Your pull requests across repos, with merge, ready and close as your own presses. Reads through gh on this computer.</p>
      <Button size="sm" variant="secondary" onClick={() => openItem({ kind: 'pulls', ref: 'all', botId: agentId, title: 'Pull requests' }, { beside: true })}>Open pull requests</Button>
    </section>
  )
}

registerTabKind({ kind: 'pulls', icon: 'branch', title: (t) => t.title || 'Pull requests', component: PullsTab })
