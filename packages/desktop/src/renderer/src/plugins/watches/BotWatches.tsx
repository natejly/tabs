import { useCallback, useEffect, useState } from 'react'
import { req, errText } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { askConfirm, Button, Field, Select, type SelectOption } from '../../ui'
import '../botcomputer/botcomputer.css'

type Kind = 'git' | 'github' | 'url' | 'log' | 'command' | 'schedule'
interface WatchRow { id: string; name: string; kind: Kind; config: Record<string, string>; everyMinutes: number; createdBy: 'owner' | 'bot'; status: string; lastCheckedAt: number | null; lastChangeAt: number | null; lastEvent: string | null; failures: number; lastError: string | null }
interface List { watches: WatchRow[]; limits: { minMinutes: Record<Kind, number> } }
const KINDS: SelectOption[] = [
  { value: 'git', label: 'A git repository or branch (new commits)' }, { value: 'github', label: 'GitHub pull requests, issues or CI' }, { value: 'url', label: 'A web page changing' },
  { value: 'log', label: 'A log file matching a pattern' }, { value: 'command', label: 'A command\'s output' }, { value: 'schedule', label: 'A schedule' },
]
const WHAT: SelectOption[] = [{ value: 'prs', label: 'Pull requests' }, { value: 'issues', label: 'Issues' }, { value: 'ci', label: 'CI runs' }]
const FIELDS: Record<Kind, { key: string; label: string; ph: string; req?: boolean }[]> = {
  git: [{ key: 'source', label: 'Repository folder or https URL', ph: '/srv/repos/app', req: true }, { key: 'branch', label: 'Branch (all if empty)', ph: 'main' }],
  github: [{ key: 'repo', label: 'Repository', ph: 'owner/name', req: true }, { key: 'branch', label: 'Branch (CI only)', ph: 'main' }],
  url: [{ key: 'url', label: 'Page address', ph: 'https://example.com/changelog', req: true }],
  log: [{ key: 'path', label: 'Log file', ph: '/var/log/app.log', req: true }, { key: 'pattern', label: 'Pattern (regular expression)', ph: 'error|panic' }],
  command: [{ key: 'command', label: 'Read-only command', ph: 'cat status.txt', req: true }, { key: 'pattern', label: 'Pattern (optional)', ph: 'fail' }],
  schedule: [{ key: 'cron', label: 'Schedule (cron)', ph: '0 3 * * *', req: true }, { key: 'prompt', label: 'What to do', ph: 'Check the repos and note anything odd.', req: true }],
}
const describe = (w: WatchRow): string => w.kind === 'git' ? `${w.config.source}${w.config.branch ? ` · ${w.config.branch}` : ''}` : w.kind === 'github' ? `${w.config.repo} · ${w.config.what}` : w.kind === 'url' ? w.config.url! : w.kind === 'log' ? `${w.config.path}${w.config.pattern ? ` · ${w.config.pattern}` : ''}` : w.kind === 'command' ? w.config.command! : `${w.config.cron}`

/** The Bot's Details tab: what it is watching, when each last looked and last saw a change, and a form to add one. The owner sets the poll gap; a Bot cannot go below the minimum. */
export function BotWatches({ agentId }: { agentId?: string }) {
  const { toast } = useApp()
  const [d, setD] = useState<List | null>(null)
  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<Kind>('git')
  const [what, setWhat] = useState('prs')
  const [name, setName] = useState('')
  const [every, setEvery] = useState('5')
  const [vals, setVals] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const load = useCallback(() => { if (agentId) req<List>('GET', `/api/watches?agentId=${encodeURIComponent(agentId)}`).then(setD).catch(() => setD(null)) }, [agentId])
  useEffect(() => { setD(null); load(); const t = setInterval(load, 10_000); return () => clearInterval(t) }, [load])
  if (!agentId || !d) return null
  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => { setBusy(key); try { await fn(); if (done) toast(done) } catch (e) { toast(errText(e)) } setBusy(''); load() }
  const min = d.limits.minMinutes[kind]
  const fields = FIELDS[kind]
  const ready = name.trim() && fields.every((f) => !f.req || vals[f.key]?.trim()) && Number(every) > 0
  const create = () => act('create', async () => {
    const config = Object.fromEntries(fields.map((f) => [f.key, (vals[f.key] ?? '').trim()]).filter(([, v]) => v))
    await req('POST', '/api/watches', { agentId, kind, name: name.trim(), everyMinutes: Number(every), config: kind === 'github' ? { ...config, what } : config })
    setAdding(false); setName(''); setVals({})
  }, 'Watch added')
  return (
    <section className="pane-section bc" aria-label="Watches" data-testid="bot-watches">
      <div className="bset-block">
        <div className="row gap"><h3 className="pane-title grow">Watches</h3>{!adding && <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>Add a watch</Button>}</div>
        <p className="hint">A watch wakes this Bot only when something really changes. It checks no faster than every {min} minutes for the kind you pick.</p>
        {d.watches.length === 0 && !adding && <p className="hint">No watches yet.</p>}
        {d.watches.map((w) => (
          <div className="bset-row" key={w.id} data-testid={`watch-${w.id}`}>
            <div><strong>{w.name}</strong>
              <span className="hint truncate">{KINDS.find((k) => k.value === w.kind)?.label} · {describe(w)}</span>
              <span className="hint">{w.status === 'watching' ? `Every ${w.everyMinutes} min` : w.status}{w.lastCheckedAt ? ` · looked ${formatRelative(w.lastCheckedAt, Date.now())}` : ''}{w.lastChangeAt ? ` · changed ${formatRelative(w.lastChangeAt, Date.now())}` : ''}{w.createdBy === 'bot' ? ' · made by the Bot' : ''}</span>
              {w.lastError && w.failures > 0 && <span className="hint">Last error: {w.lastError}</span>}</div>
            <div className="row gap bc-btns">
              {w.status === 'paused (approval)' && <Button size="sm" variant="primary" loading={busy === w.id} onClick={() => void act(w.id, () => req('POST', `/api/watches/${w.id}/approve`, {}), 'Allowed')}>Allow</Button>}
              {w.status !== 'paused (approval)' && w.kind !== 'schedule' && <Button size="sm" variant="secondary" loading={busy === w.id} onClick={() => void act(w.id, () => req('PATCH', `/api/watches/${w.id}`, { paused: w.status === 'watching' }), w.status === 'watching' ? 'Paused' : 'Resumed')}>{w.status === 'watching' ? 'Pause' : 'Resume'}</Button>}
              <Button size="sm" variant="ghost" aria-label={`Delete ${w.name}`} onClick={async () => { if (await askConfirm({ title: `Delete "${w.name}"?`, confirmLabel: 'Delete', danger: true })) void act(w.id, () => req('DELETE', `/api/watches/${w.id}`), 'Deleted') }}>Delete</Button>
            </div>
          </div>))}
        {adding && (
          <div className="bset-block" data-testid="watch-form">
            <Field label="What to watch">{(id) => <Select id={id} label="What to watch" value={kind} options={KINDS} onChange={(v) => { setKind(v as Kind); setVals({}); setEvery(String(d.limits.minMinutes[v as Kind] > 5 ? d.limits.minMinutes[v as Kind] : 5)) }} />}</Field>
            <Field label="Name">{(id) => <input id={id} className="input" value={name} placeholder="Name" onChange={(e) => setName(e.target.value)} />}</Field>
            {fields.map((f) => <Field key={f.key} label={f.label}>{(id) => <input id={id} className="input" value={vals[f.key] ?? ''} placeholder={f.ph} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} />}</Field>)}
            {kind === 'github' && <Field label="Watch">{(id) => <Select id={id} label="Watch" value={what} options={WHAT} onChange={setWhat} />}</Field>}
            {kind !== 'schedule' && <Field label={`Check every (minutes, at least ${min})`}>{(id) => <input id={id} className="input bc-num" type="number" min={min} value={every} onChange={(e) => setEvery(e.target.value)} />}</Field>}
            <div className="row gap"><Button size="sm" variant="primary" disabled={!ready} loading={busy === 'create'} onClick={() => void create()}>Add watch</Button><Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button></div>
          </div>)}
      </div>
    </section>
  )
}
