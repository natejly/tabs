import { OUTSIDE_CLIENT_LABELS, OUTSIDE_CLIENTS, OUTSIDE_DEFAULT_SCOPES, OUTSIDE_LEVEL_LABELS, OUTSIDE_LEVELS, outsideLevelOf, outsideLevelScopes, OUTSIDE_SNIPPET_WHERE, OUTSIDE_START_LABELS, OUTSIDE_START_MODES, outsideSnippet, type OutsideAgent, type OutsideAgentCreated, type OutsideAgentsRes, type OutsideClient, type OutsideLevel, type OutsidePairCode, type OutsideScopes, type OutsideStart } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText, req } from '../../api'
import { ago } from '../../lib/openBox'
import { Banner, Button, Checkbox, Dialog, Select } from '../../ui'
import { useCodeConfig } from '../coding/hooks'
import { t } from '../../../../shared/i18n'

// Outside agents (T3 row 42): Claude Code, Codex or Cursor in the owner's own terminal reach Boathouse's loopback /mcp with a token made here. Owner-only routes.
const B = '/api/claude-code/outside-agents'
const api = {
  list: () => req<OutsideAgentsRes>('GET', B),
  create: (b: { name: string; client: OutsideClient; scopes: OutsideScopes }) => req<OutsideAgentCreated>('POST', B, b),
  patch: (id: string, b: { name?: string; scopes?: OutsideScopes }) => req<OutsideAgent>('PATCH', `${B}/${encodeURIComponent(id)}`, b),
  code: (b: { name: string; client: OutsideClient; scopes: OutsideScopes }) => req<OutsidePairCode>('POST', `${B}/codes`, b),
  revoke: (id: string) => req<{ ok: true }>('DELETE', `${B}/${encodeURIComponent(id)}`),
}
const CLIENTS = OUTSIDE_CLIENTS.map((value) => ({ value, label: OUTSIDE_CLIENT_LABELS[value] }))
const STARTS = OUTSIDE_START_MODES.map((value) => ({ value, label: OUTSIDE_START_LABELS[value] }))
const YESNO = [{ value: 'yes', get label() { return t('Allowed') } }, { value: 'no', get label() { return t('Not allowed') } }]
const REPO_MODES = [{ value: 'all', get label() { return t('All repos') } }, { value: 'some', get label() { return t('Only the ones I pick') } }]

/** Settings › Claude Code › Outside agents: connect an agent (token + snippet, shown once), change what it may do, see what it did, revoke. */
export function OutsideAgents() {
  const [data, setData] = useState<OutsideAgentsRes | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [edit, setEdit] = useState<OutsideAgent | 'new' | null>(null)
  const [made, setMade] = useState<OutsideAgentCreated | null>(null)
  const [code, setCode] = useState<(OutsidePairCode & { name: string }) | null>(null)
  const [revoke, setRevoke] = useState<OutsideAgent | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const load = async () => { try { setData(await api.list()) } catch (e) { setErr(errText(e)) } }
  useEffect(() => { void load() }, [])
  if (!data) return err ? <Banner kind="error">{err}</Banner> : null
  return (
    <section className="stack gap-3" aria-label={t('Outside agents')} data-setting="coding.outside-agents">
      <div className="row gap">
        <h3 className="code-group grow">{t('Outside agents')}</h3>
        <Button size="sm" icon="plus" onClick={() => setEdit('new')}>{t('Connect an agent')}</Button>
      </div>
      <p className="hint">{t('Let Claude Code, Codex or Cursor running in your own terminal start and follow coding sessions here, over MCP on the computer that runs Tabs only. It is never you: you approve its starts unless you say otherwise, it cannot answer approvals, plans or questions, and its sessions ask you before every shell command.')}</p>
      {data.agents.length === 0 && <p className="hint" data-testid="oa-empty">{t('No agents connected.')}</p>}
      {data.agents.length > 0 && (
        <ul className="code-list" aria-label={t('Connected agents')}>
          {data.agents.map((a) => (
            <li key={a.id} className="code-row col" data-testid="oa-row">
              <div className="row gap">
                <span className="grow stack">
                  <b>{a.name}</b>
                  <span className="hint">{t('{v0} · token …{hint} · {v2} · {v3}', { v0: OUTSIDE_CLIENT_LABELS[a.client], hint: a.hint, v2: scopeWords(a.scopes), v3: a.lastUsedAt ? `used ${ago(a.lastUsedAt, Date.now())}` : 'never used' })}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id}>{t('Activity')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setEdit(a)}>{t('Edit')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setRevoke(a)}>{t('Revoke')}</Button>
              </div>
              {open === a.id && (a.activity.length
                ? <ul className="oa-activity" aria-label={`Activity of ${a.name}`}>{a.activity.slice(0, 20).map((e, i) => <li key={i} className={e.ok ? '' : 'bad'}><span className="hint">{ago(e.at, Date.now())}</span> <span className="mono">{e.tool}</span> {e.ok ? '' : t('refused: ')}{e.note}</li>)}</ul>
                : <p className="hint">{t('No calls yet.')}</p>)}
            </li>
          ))}
        </ul>
      )}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {edit && <EditDialog agent={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={(r) => { setEdit(null); if (r) setMade(r); void load() }} onCode={(c) => { setEdit(null); setCode(c) }} />}
      {made && <ConnectStep made={made} connected={!!data.agents.find((a) => a.id === made.agent.id)?.lastUsedAt} onPoll={load} onClose={() => setMade(null)} />}
      {code && (
        <Dialog title={`Pairing code for ${code.name}`} onClose={() => { setCode(null); void load() }} footer={<Button variant="primary" onClick={() => { setCode(null); void load() }}>{t('Done')}</Button>}>
          <div className="stack gap-2">
            <p>{t('Step 3 of 3. Give the agent this one-time code instead of a token. It works once, for 10 minutes, from this computer only.')}</p>
            <Snippet text={code.code} />
            <p className="hint">{t('The agent trades it for its own token:')}</p>
            <Snippet text={`curl -s -X POST ${code.url} -H 'content-type: application/json' -d '{"code":"${code.code}"}'`} />
            <p className="hint">{t('The reply holds its token and the MCP address ({v0}); add them as in the token snippets.', { v0: code.url.replace('/pair', '') })}</p>
          </div>
        </Dialog>
      )}
      {revoke && (
        <Dialog role="alertdialog" size="sm" title={`Revoke ${revoke.name}?`} onClose={() => setRevoke(null)} footer={<><Button variant="ghost" onClick={() => setRevoke(null)}>{t('Cancel')}</Button><Button variant="danger" onClick={() => { const id = revoke.id; setRevoke(null); void api.revoke(id).then(load, (e) => setErr(errText(e))) }}>{t('Revoke')}</Button></>}>
          {t('Its token stops working at once. Sessions it started keep running; stop them from their tabs.')}</Dialog>
      )}
    </section>
  )
}

const scopeWords = (s: OutsideScopes): string => [outsideLevelOf(s) === 'custom' ? 'custom access' : outsideLevelOf(s),s.repos === 'all' ? 'all repos' : `${s.repos.length} repo${s.repos.length === 1 ? '' : 's'}`, `start: ${OUTSIDE_START_LABELS[s.start].toLowerCase()}`].join(' · ')

function Snippet({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="oa-snippet">
      <pre className="mono" data-testid="oa-snippet">{text}</pre>
      <Button size="sm" icon={copied ? 'check' : 'copy'} onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})}>{copied ? t('Copied') : t('Copy')}</Button>
    </div>
  )
}

/** New agent (name, client, scopes) or an existing one's name and scopes. Every scope is a select. */
/** Wizard step 3: the snippet, then watch for the agent's first call so the owner sees it worked. */
function ConnectStep({ made, connected, onPoll, onClose }: { made: OutsideAgentCreated; connected: boolean; onPoll(): Promise<void>; onClose(): void }) {
  useEffect(() => { if (connected) return; const t = setInterval(() => void onPoll(), 2500); return () => clearInterval(t) }, [connected, onPoll])
  return (
    <Dialog title={`Connect ${made.agent.name}`} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t('Done')}</Button>}>
      <div className="stack gap-2">
        <p>{t('Step 3 of 3. {v0} The token is shown only now; Tabs keeps a hash of it.', { v0: OUTSIDE_SNIPPET_WHERE[made.agent.client] })}</p>
        <Snippet text={outsideSnippet(made.agent.client, made.url, made.token)} />
        <p className={connected ? 'hint ok' : 'hint'} data-testid="oa-connected">{connected ? t('Connected: the agent made its first call.') : t('Waiting for the agent to call in...')}</p>
      </div>
    </Dialog>
  )
}

function EditDialog({ agent, onClose, onSaved, onCode }: { agent?: OutsideAgent; onClose(): void; onSaved(r?: OutsideAgentCreated): void; onCode(c: OutsidePairCode & { name: string }): void }) {
  const { config } = useCodeConfig()
  const repos = config?.repos ?? []
  const [name, setName] = useState(agent?.name ?? '')
  const [client, setClient] = useState<OutsideClient>(agent?.client ?? 'claude')
  const [s, setS] = useState<OutsideScopes>(agent?.scopes ?? OUTSIDE_DEFAULT_SCOPES)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const picked = s.repos === 'all' ? [] : s.repos
  const ok = name.trim() !== '' && (s.repos === 'all' || s.repos.length > 0)
  const level = outsideLevelOf(s)
  const mk = async () => { setBusy(true); setErr(null); try { onCode({ ...(await api.code({ name: name.trim(), client, scopes: s })), name: name.trim() }) } catch (e) { setErr(errText(e)); setBusy(false) } }
  const yn = (k: 'message' | 'finish' | 'stop' | 'organize' | 'configure' | 'transfer' | 'routines', label: string) => (
    <div className="oa-field"><span>{label}</span><Select label={label} value={s[k] === true ? 'yes' : 'no'} options={YESNO} onChange={(v) => setS({ ...s, [k]: v === 'yes' })} /></div>
  )
  const save = async () => {
    setBusy(true); setErr(null)
    try {
      if (agent) { await api.patch(agent.id, { name: name.trim(), scopes: s }); onSaved() }
      else onSaved(await api.create({ name: name.trim(), client, scopes: s }))
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Dialog title={agent ? `Edit ${agent.name}` : t('Connect an agent (step 1 and 2 of 3)')} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>{!agent && <Button variant="ghost" loading={busy} disabled={!ok} onClick={() => void mk()}>{t('Pairing code instead')}</Button>}<Button variant="primary" loading={busy} disabled={!ok} onClick={() => void save()}>{agent ? t('Save') : t('Create token')}</Button></>}>
      <div className="stack gap-2 oa-form">
        <div className="oa-field"><span>{t('Name')}</span><input aria-label={t('Name')} value={name} maxLength={60} placeholder={t('My terminal')} onChange={(e) => setName(e.target.value)} /></div>
        {!agent && <div className="oa-field"><span>{t('Agent')}</span><Select label={t('Agent')} value={client} options={CLIENTS} onChange={(v) => setClient(v as OutsideClient)} /></div>}
        <div className="oa-field"><span>{t('Repos')}</span><Select label={t('Repos')} value={s.repos === 'all' ? 'all' : 'some'} options={REPO_MODES} onChange={(v) => setS({ ...s, repos: v === 'all' ? 'all' : [] })} /></div>
        {s.repos !== 'all' && (repos.length
          ? <div className="stack gap-1 oa-repos">{repos.map((r) => <Checkbox key={r.id} label={r.label} checked={picked.includes(r.id)} onChange={(on) => setS({ ...s, repos: on ? [...picked, r.id] : picked.filter((x) => x !== r.id) })} />)}</div>
          : <p className="hint">{t('Add a repo first (Claude Code › Repos).')}</p>)}
        <div className="oa-field"><span>{t('Access level')}</span><Select label={t('Access level')} value={level} options={[...OUTSIDE_LEVELS.map((value) => ({ value, label: OUTSIDE_LEVEL_LABELS[value] })), ...(level === 'custom' ? [{ value: 'custom', label: t('Custom (the switches below)') }] : [])]} onChange={(v) => v !== 'custom' && setS(outsideLevelScopes(v as OutsideLevel, s.repos))} /></div>
        <div className="oa-field"><span>{t('Start sessions')}</span><Select label={t('Start sessions')} value={s.start} options={STARTS} onChange={(v) => setS({ ...s, start: v as OutsideStart })} /></div>
        {s.start === 'auto' && <p className="hint">{t('Engines that only you may drive still refuse, and engines that cannot ask first still show you a card.')}</p>}
        {yn('message', 'Message its sessions')}
        {yn('finish', 'Finish its sessions')}
        {yn('stop', 'Stop its sessions')}
        {yn('organize', 'Pin, tag and group its sessions')}
        {yn('configure', 'Change model and effort')}
        {yn('transfer', 'Move sessions to another computer (asks you)')}
        {yn('routines', 'Schedule tasks (asks you each time)')}
        {err && <Banner kind="error">{err}</Banner>}
      </div>
    </Dialog>
  )
}
