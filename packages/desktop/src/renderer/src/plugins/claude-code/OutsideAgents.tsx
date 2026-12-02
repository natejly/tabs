import { OUTSIDE_CLIENT_LABELS, OUTSIDE_CLIENTS, OUTSIDE_DEFAULT_SCOPES, OUTSIDE_SNIPPET_WHERE, OUTSIDE_START_LABELS, OUTSIDE_START_MODES, outsideSnippet, type OutsideAgent, type OutsideAgentCreated, type OutsideAgentsRes, type OutsideClient, type OutsideScopes, type OutsideStart } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText, req } from '../../api'
import { ago } from '../../lib/openBox'
import { Banner, Button, Checkbox, Dialog, Select } from '../../ui'
import { useCodeConfig } from '../coding/hooks'

// Outside agents (T3 row 42): Claude Code, Codex or Cursor in the owner's own terminal reach Boathouse's loopback /mcp with a token made here. Owner-only routes.
const B = '/api/claude-code/outside-agents'
const api = {
  list: () => req<OutsideAgentsRes>('GET', B),
  create: (b: { name: string; client: OutsideClient; scopes: OutsideScopes }) => req<OutsideAgentCreated>('POST', B, b),
  patch: (id: string, b: { name?: string; scopes?: OutsideScopes }) => req<OutsideAgent>('PATCH', `${B}/${encodeURIComponent(id)}`, b),
  revoke: (id: string) => req<{ ok: true }>('DELETE', `${B}/${encodeURIComponent(id)}`),
}
const CLIENTS = OUTSIDE_CLIENTS.map((value) => ({ value, label: OUTSIDE_CLIENT_LABELS[value] }))
const STARTS = OUTSIDE_START_MODES.map((value) => ({ value, label: OUTSIDE_START_LABELS[value] }))
const YESNO = [{ value: 'yes', label: 'Allowed' }, { value: 'no', label: 'Not allowed' }]
const REPO_MODES = [{ value: 'all', label: 'All repos' }, { value: 'some', label: 'Only the ones I pick' }]

/** Settings › Claude Code › Outside agents: connect an agent (token + snippet, shown once), change what it may do, see what it did, revoke. */
export function OutsideAgents() {
  const [data, setData] = useState<OutsideAgentsRes | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [edit, setEdit] = useState<OutsideAgent | 'new' | null>(null)
  const [made, setMade] = useState<OutsideAgentCreated | null>(null)
  const [revoke, setRevoke] = useState<OutsideAgent | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const load = async () => { try { setData(await api.list()) } catch (e) { setErr(errText(e)) } }
  useEffect(() => { void load() }, [])
  if (!data) return err ? <Banner kind="error">{err}</Banner> : null
  return (
    <section className="stack gap-3" aria-label="Outside agents">
      <div className="row gap">
        <h3 className="code-group grow">Outside agents</h3>
        <Button size="sm" icon="plus" onClick={() => setEdit('new')}>Connect an agent</Button>
      </div>
      <p className="hint">Let Claude Code, Codex or Cursor running in your own terminal start and follow coding sessions here, over MCP on the computer that runs Tabs only. It is never you: you approve its starts unless you say otherwise, it cannot answer approvals, plans or questions, and its sessions ask you before every shell command.</p>
      {data.agents.length === 0 && <p className="hint" data-testid="oa-empty">No agents connected.</p>}
      {data.agents.length > 0 && (
        <ul className="code-list" aria-label="Connected agents">
          {data.agents.map((a) => (
            <li key={a.id} className="code-row col" data-testid="oa-row">
              <div className="row gap">
                <span className="grow stack">
                  <b>{a.name}</b>
                  <span className="hint">{OUTSIDE_CLIENT_LABELS[a.client]} · token …{a.hint} · {scopeWords(a.scopes)} · {a.lastUsedAt ? `used ${ago(a.lastUsedAt, Date.now())}` : 'never used'}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id}>Activity</Button>
                <Button size="sm" variant="ghost" onClick={() => setEdit(a)}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => setRevoke(a)}>Revoke</Button>
              </div>
              {open === a.id && (a.activity.length
                ? <ul className="oa-activity" aria-label={`Activity of ${a.name}`}>{a.activity.slice(0, 20).map((e, i) => <li key={i} className={e.ok ? '' : 'bad'}><span className="hint">{ago(e.at, Date.now())}</span> <span className="mono">{e.tool}</span> {e.ok ? '' : 'refused: '}{e.note}</li>)}</ul>
                : <p className="hint">No calls yet.</p>)}
            </li>
          ))}
        </ul>
      )}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {edit && <EditDialog agent={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={(r) => { setEdit(null); if (r) setMade(r); void load() }} />}
      {made && (
        <Dialog title={`Connect ${made.agent.name}`} onClose={() => setMade(null)} footer={<Button variant="primary" onClick={() => setMade(null)}>Done</Button>}>
          <div className="stack gap-2">
            <p>{OUTSIDE_SNIPPET_WHERE[made.agent.client]} The token is shown only now; Tabs keeps a hash of it.</p>
            <Snippet text={outsideSnippet(made.agent.client, made.url, made.token)} />
          </div>
        </Dialog>
      )}
      {revoke && (
        <Dialog role="alertdialog" size="sm" title={`Revoke ${revoke.name}?`} onClose={() => setRevoke(null)} footer={<><Button variant="ghost" onClick={() => setRevoke(null)}>Cancel</Button><Button variant="danger" onClick={() => { const id = revoke.id; setRevoke(null); void api.revoke(id).then(load, (e) => setErr(errText(e))) }}>Revoke</Button></>}>
          Its token stops working at once. Sessions it started keep running; stop them from their tabs.
        </Dialog>
      )}
    </section>
  )
}

const scopeWords = (s: OutsideScopes): string => [s.repos === 'all' ? 'all repos' : `${s.repos.length} repo${s.repos.length === 1 ? '' : 's'}`, `start: ${OUTSIDE_START_LABELS[s.start].toLowerCase()}`].join(' · ')

function Snippet({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="oa-snippet">
      <pre className="mono" data-testid="oa-snippet">{text}</pre>
      <Button size="sm" icon={copied ? 'check' : 'copy'} onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  )
}

/** New agent (name, client, scopes) or an existing one's name and scopes. Every scope is a select. */
function EditDialog({ agent, onClose, onSaved }: { agent?: OutsideAgent; onClose(): void; onSaved(r?: OutsideAgentCreated): void }) {
  const { config } = useCodeConfig()
  const repos = config?.repos ?? []
  const [name, setName] = useState(agent?.name ?? '')
  const [client, setClient] = useState<OutsideClient>(agent?.client ?? 'claude')
  const [s, setS] = useState<OutsideScopes>(agent?.scopes ?? OUTSIDE_DEFAULT_SCOPES)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const picked = s.repos === 'all' ? [] : s.repos
  const ok = name.trim() !== '' && (s.repos === 'all' || s.repos.length > 0)
  const yn = (k: 'message' | 'finish' | 'stop', label: string) => (
    <div className="oa-field"><span>{label}</span><Select label={label} value={s[k] ? 'yes' : 'no'} options={YESNO} onChange={(v) => setS({ ...s, [k]: v === 'yes' })} /></div>
  )
  const save = async () => {
    setBusy(true); setErr(null)
    try {
      if (agent) { await api.patch(agent.id, { name: name.trim(), scopes: s }); onSaved() }
      else onSaved(await api.create({ name: name.trim(), client, scopes: s }))
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Dialog title={agent ? `Edit ${agent.name}` : 'Connect an agent'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!ok} onClick={() => void save()}>{agent ? 'Save' : 'Create token'}</Button></>}>
      <div className="stack gap-2 oa-form">
        <div className="oa-field"><span>Name</span><input aria-label="Name" value={name} maxLength={60} placeholder="My terminal" onChange={(e) => setName(e.target.value)} /></div>
        {!agent && <div className="oa-field"><span>Agent</span><Select label="Agent" value={client} options={CLIENTS} onChange={(v) => setClient(v as OutsideClient)} /></div>}
        <div className="oa-field"><span>Repos</span><Select label="Repos" value={s.repos === 'all' ? 'all' : 'some'} options={REPO_MODES} onChange={(v) => setS({ ...s, repos: v === 'all' ? 'all' : [] })} /></div>
        {s.repos !== 'all' && (repos.length
          ? <div className="stack gap-1 oa-repos">{repos.map((r) => <Checkbox key={r.id} label={r.label} checked={picked.includes(r.id)} onChange={(on) => setS({ ...s, repos: on ? [...picked, r.id] : picked.filter((x) => x !== r.id) })} />)}</div>
          : <p className="hint">Add a repo first (Claude Code › Repos).</p>)}
        <div className="oa-field"><span>Start sessions</span><Select label="Start sessions" value={s.start} options={STARTS} onChange={(v) => setS({ ...s, start: v as OutsideStart })} /></div>
        {s.start === 'auto' && <p className="hint">Engines that only you may drive still refuse, and engines that cannot ask first still show you a card.</p>}
        {yn('message', 'Message its sessions')}
        {yn('finish', 'Finish its sessions')}
        {yn('stop', 'Stop its sessions')}
        {err && <Banner kind="error">{err}</Banner>}
      </div>
    </Dialog>
  )
}
