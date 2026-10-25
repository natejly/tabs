import type { Agent, BoxResponse, ConciergeMode, BoxState, Effort, ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, getConnection } from '../api'
import { ModelPicker } from '../components/ModelPicker'
import { groupModels, ModelSelect, useProviders } from '../components/ModelSelect'
import { useApp } from '../context'
import { Banner, EmptyState, Field, Segmented, Skeleton, Switch } from '../ui'
import { shownError } from '../lib/visibility'
import { Sec, type Save } from './common'
import { PluginSettings } from '../components/PluginSurfaces'

const EFFORTS: Effort[] = ['low', 'medium', 'high']
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)

/** Provider keys, default + reviewer model, effort, and a per-Bot override table. Every model choice comes from the server's provider list. */
export function ModelsPage({ save }: { save: Save }) {
  const { settings, agents, refreshAgents, devMode } = useApp()
  const { list, reload } = useProviders()
  const [err, setErr] = useState<string | null>(null)
  const bots = agents.filter((a) => a.kind === 'bot')
  const setBot = (a: Agent, model: string) => {
    setErr(null)
    api.updateAgent(a.id, { model }).then(refreshAgents).catch((e) => setErr(errText(e)))
  }
  const pick = (label: string, hint: string, key: 'model' | 'reviewerModel') => (
    <Field label={label}>
      {(id) => (
        <>
          {list ? <ModelSelect id={id} list={list} value={settings[key]} onChange={(v) => save({ [key]: v })} /> : <Skeleton lines={1} />}
          <span className="hint desc">{hint}</span>
        </>
      )}
    </Field>
  )
  return (
    <Sec title="Models">
      <div className="stack gap">
        <span className="item-title">Providers</span>
        <p className="hint desc">API keys are encrypted on the server and never shown again once saved.</p>
        <ChatGptPlan />
        {!list ? <Skeleton lines={3} /> : list.filter((p) => p.id !== 'local').map((p) => <ProviderCard key={p.id} p={p} reload={reload} />)}
        {devMode && <LocalBackends reload={reload} />}
      </div>
      {list && !list.some((p) => p.connected) && <Banner kind="warn">No provider is connected. Add an API key above.</Banner>}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {pick('Default model', 'Used by every Bot that has no override below.', 'model')}
      {devMode && <Field label="Reviewer model">
        {(id) => (
          <>
            {list ? <ModelPicker id={id} label="Reviewer model" value={settings.reviewerModel} options={[]} groups={groupModels(list, true)} onChange={(v) => save({ reviewerModel: v })} /> : <Skeleton lines={1} />}
            <span className="hint desc">Checks risky actions before they run. If its provider has no key, those actions wait for you.</span>
          </>
        )}
      </Field>}
      <Field label="Live activity line">
        {(id) => (
          <>
            <label className="check"><Switch label="Live activity line" checked={settings.activity.enabled} onChange={(v) => save({ activity: { ...settings.activity, enabled: v } })} /> Show what a Bot is doing while it works</label>
            <span className="hint desc">Simple chat only (Dev mode shows the Bot's thinking instead and makes no extra calls). A small fast model writes the line from tool names and the Bot's reasoning; without one, plain labels are used.</span>
            {devMode && settings.activity.enabled && (list
              ? <ModelPicker id={id} label="Activity line model" value={settings.activity.model} options={[{ id: '', label: 'Automatic' }]} groups={groupModels(list, true)} onChange={(v) => save({ activity: { ...settings.activity, model: v } })} />
              : <Skeleton lines={1} />)}
          </>
        )}
      </Field>
      {devMode && <Field label="Effort">
        {(id) => (
          <select id={id} value={settings.effort} onChange={(e) => save({ effort: e.target.value as Effort })}>
            {EFFORTS.map((x) => <option key={x} value={x}>{cap(x)}</option>)}
          </select>
        )}
      </Field>}
      {devMode && <PluginSettings place="models" />}
      {devMode && <details>
        <summary className="item-title">Per-Bot model ({bots.length})</summary>
        {bots.length === 0 ? <EmptyState title="No Bots" /> : (
          <table className="table">
            <thead><tr><th>Bot</th><th>Model</th></tr></thead>
            <tbody>
              {bots.map((a) => (
                <tr key={a.id}>
                  <td>{a.name}</td>
                  <td>
                    {list
                      ? <ModelSelect list={list} value={a.model ?? ''} none="Use default" label={`${a.name} model`} onChange={(v) => setBot(a, v)} />
                      : <span className="hint">{a.model || 'Use default'}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>}
    </Sec>
  )
}

const USAGE_URL = 'https://chatgpt.com/settings/usage'

/** ChatGPT subscription. The token is not an API key. Remaining usage is shown only when the API provides it. */
function ChatGptPlan() {
  const { settings, patchSettings, devMode } = useApp()
  const [row, setRow] = useState<{ status: string; sharing: boolean; email?: string; usage: number | null; usageNote: string; manageUrl: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(() => api.chatgpt().then(setRow).catch(() => setRow(null)), [])
  useEffect(() => { void load() }, [load])
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setNote(null)
    try { await fn(); await load() } catch (e) { setNote(shownError(errText(e), devMode)) } finally { setBusy(false) }
  }
  const on = row?.status === 'connected' && row.sharing
  const again = row?.status === 'reauth_required'
  return (
    <div className="card" role="group" aria-label="ChatGPT plan">
      <div className="row gap">
        <strong className="grow">ChatGPT plan</strong>
        {on ? <span className="badge ok">Connected</span> : <span className="badge">{again ? 'Needs sign-in' : 'Not connected'}</span>}
      </div>
      {on && <p className="hint">Using ChatGPT plan{row?.email ? ` · ${row.email}` : ''}</p>}
      {on && row?.usage == null && <p className="hint">{row.usageNote}</p>}
      {on && typeof row?.usage === 'number' && <p className="hint">{row.usage} left this week</p>}
      {on && <a href={row?.manageUrl || USAGE_URL} onClick={(e) => { e.preventDefault(); void window.desktop.openExternal(row?.manageUrl || USAGE_URL).catch(() => {}) }}>Manage usage</a>}
      {again && <p className="hint">Sign in again to keep using your plan.</p>}
      <div className="row gap">
        {!on && <button className="btn sm primary" disabled={busy} aria-busy={busy} onClick={() => void run(() => api.connectApp('chatgpt', { step: 'start' }))}>Sign in with ChatGPT</button>}
        {on && <button className="btn sm ghost danger" disabled={busy} onClick={() => void run(() => api.disconnectApp('chatgpt'))}>Sign out</button>}
      </div>
      <div className="row gap">
        <Switch label="When my ChatGPT plan runs out, use my API key" checked={settings.planFallback === true} onChange={(v) => void patchSettings({ planFallback: v })} />
        <span>When my ChatGPT plan runs out, use my API key</span>
      </div>
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}

function LocalBackends({ reload }: { reload(): Promise<unknown> }) {
  const [rows, setRows] = useState<{ id: string; label: string; installed: boolean; running: boolean }[] | null>(null)
  const [active, setActive] = useState('')
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    api.localRuntimes().then((r) => { setRows(r.runtimes); setActive(r.active); setUrl(r.endpoint); setErr(null); return reload() }).catch((e) => setErr(errText(e)))
  }, [reload])
  useEffect(() => { load() }, [load])
  const pick = (id: string) => {
    setActive(id)
    api.setCapability('local-runtime', id).then(() => load()).catch((e) => setErr(errText(e)))
  }
  const saveUrl = () => {
    api.saveLocalEndpoint(url.trim(), key.trim() || undefined).then(() => { setKey(''); return load() }).catch((e) => setErr(errText(e)))
  }
  const status = (r: { installed: boolean; running: boolean }) => r.running ? 'Running' : r.installed ? 'Installed' : 'Not installed'
  return (
    <Field label="Local backend">
      {(id) => (
        <>
          <select id={id} aria-label="Local backend" value={rows ? active : ''} disabled={!rows} onChange={(e) => pick(e.target.value)}>
            {!rows && <option value="">Checking…</option>}
            {rows?.map((r) => <option key={r.id} value={r.id}>{r.label} — {status(r)}</option>)}
          </select>
          <span className="hint desc">The running server is used for local models. Other server is any OpenAI-compatible address.</span>
          {active === 'openai-compat' && (
            <div className="row gap">
              <input aria-label="Server address" className="grow" placeholder="http://127.0.0.1:8000/v1" value={url} onChange={(e) => setUrl(e.target.value)} />
              <input aria-label="Server key" type="password" autoComplete="off" placeholder="Key, if it asks" value={key} onChange={(e) => setKey(e.target.value)} />
              <button className="btn sm" onClick={saveUrl}>Save</button>
            </div>
          )}
          {err && <div className="error-text" role="alert">{err}</div>}
        </>
      )}
    </Field>
  )
}

/** One card per provider. Keys live encrypted on the server; the app only ever sees the last 4 characters. */
function ProviderCard({ p, reload }: { p: ProviderInfo; reload(): Promise<unknown> }) {
  const [editing, setEditing] = useState(!p.last4 && !p.connected)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true); setNote(null)
    try { await fn(); setKey(''); setEditing(false); await reload(); if (done) setNote({ ok: true, text: done }) } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(false) }
  }
  const test = () => run(async () => {
    const fresh = (await api.providers()).find((x) => x.id === p.id)
    if (!fresh?.connected) throw new Error(fresh?.error ?? 'Not connected')
  }, 'Connection OK')
  const title = p.id === 'openai' ? 'OpenAI (API key)' : p.name
  const pill = p.connected ? <span className="badge ok">Connected</span> : p.error ? <span className="badge bad">Not working</span> : <span className="badge">Not connected</span>
  return (
    <div className="card" role="group" aria-label={title}>
      <div className="row gap">
        <strong className="grow">{title}</strong>
        {pill}
      </div>
      <div className="hint">
        {p.last4 ? <>Key <span className="mono">•••• {p.last4}</span> · {p.source === 'env' ? 'From server .env' : 'Saved in Boathouse'}</> : 'No key'}
        {p.connected && <> · {p.models.length} models</>}
      </div>
      {p.error && <div className="error-text" role="alert">{p.error}</div>}
      {editing ? (
        <div className="row gap">
          <input aria-label={`${p.name} API key`} type="password" autoComplete="off" className="grow" placeholder="Paste API key" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="btn sm primary" disabled={busy || key.trim().length < 8} aria-busy={busy} onClick={() => run(() => api.setProviderKey(p.id, key.trim()), 'Key saved')}>Save</button>
          {(p.last4 || p.connected) && <button className="btn sm ghost" onClick={() => { setEditing(false); setKey('') }}>Cancel</button>}
        </div>
      ) : (
        <div className="row gap">
          <button className="btn sm" disabled={busy || !p.last4} aria-busy={busy} onClick={test}>Test</button>
          <button className="btn sm" disabled={busy} onClick={() => setEditing(true)}>{p.last4 ? 'Replace key' : 'Add key'}</button>
          {p.source === 'settings' && <button className="btn sm ghost danger" disabled={busy} onClick={() => run(() => api.removeProvider(p.id), 'Key removed')}>Remove</button>}
        </div>
      )}
      {p.source === 'env' && !editing && <span className="hint desc">This key comes from the server's environment; saving a key here overrides it.</span>}
      {note && <div className={note.ok ? 'hint' : 'error-text'} role={note.ok ? 'status' : 'alert'}>{note.text}</div>}
    </div>
  )
}

const CONCIERGE: { id: ConciergeMode; label: string; hint: string }[] = [
  { id: 'off', label: 'Off', hint: 'The main Bot answers everything itself.' },
  { id: 'suggest', label: 'Suggest only', hint: 'The main Bot proposes a Bot or crew for your request and asks you to confirm.' },
  { id: 'auto', label: 'Auto', hint: 'The main Bot hands requests to the best Bot or crew and shows an "→ Asked Budget" card.' },
]

/** Per-turn round limits and the crew cost brakes. Daily spend caps live in Usage. */
export function LimitsPage({ save }: { save: Save }) {
  const { settings } = useApp()
  const l = settings.loop, c = settings.crew
  const num = (label: string, hint: string, value: number, min: number, max: number, int: boolean, commit: (n: number) => void, unit = '') => (
    <Field label={label}>
      {(id) => (
        <>
          <NumberInput id={id} value={value} min={min} max={max} int={int} unit={unit} onCommit={commit} />
          <span className="hint">{hint}</span>
        </>
      )}
    </Field>
  )
  return (
    <Sec title="Limits">
      {num('Max steps per turn', 'Model rounds (each may call tools) before a turn stops.', l.maxRounds, 1, 200, true, (n) => save({ loop: { ...l, maxRounds: n } }))}
      {num('Max steps per subagent', 'Rounds a subagent may run.', l.subagentMaxRounds, 1, 100, true, (n) => save({ loop: { ...l, subagentMaxRounds: n } }))}
      {num('Parallel subagents', 'How many subagents one turn may run at once.', l.subagentMaxConcurrent, 1, 10, true, (n) => save({ loop: { ...l, subagentMaxConcurrent: n } }))}
      {num('Job stall', 'Wake the Bot when a background job\'s log has not grown for this long.', l.jobStallMin, 1, 240, true, (n) => save({ loop: { ...l, jobStallMin: n } }), 'min')}
      <span className="item-title">Crew</span>
      <Field label="Cost cap per owner message">
        {(id) => (
          <>
            <NumberInput id={id} value={c.costCapUsd} min={0.01} max={1000} int={false} unit="$" onCommit={(n) => save({ crew: { ...c, costCapUsd: n } })} />
            <span className="hint">A crew thread stops and says it is paused once the Bots in it have spent this much on one of your messages.</span>
          </>
        )}
      </Field>
      <Field label="Concierge routing">
        {(id) => (
          <>
            <select id={id} value={c.concierge} onChange={(e) => void save({ crew: { ...c, concierge: e.target.value as ConciergeMode } })}>
              {CONCIERGE.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <ul className="hint plain">{CONCIERGE.map((m) => <li key={m.id}><strong>{m.label}.</strong> {m.hint}</li>)}</ul>
          </>
        )}
      </Field>
      <Field label="Bot-started chats, per crew, per hour">
        {(id) => <UsdSelect id={id} value={c.botHourlyUsd} presets={[0.25, 0.5, 1, 2, 5]} onPick={(n) => save({ crew: { ...c, botHourlyUsd: n } })} hint="When a Bot writes into a quiet crew, the crew may spend this much an hour on such chats before it pauses and says so. Your own messages keep the per-message cap above." />}
      </Field>
      <Field label="Bot-to-Bot chats, all crews, per hour">
        {(id) => <UsdSelect id={id} value={c.botGlobalHourlyUsd} presets={[1, 3, 5, 10, 20]} onPick={(n) => save({ crew: { ...c, botGlobalHourlyUsd: n } })} hint="The same limit across every crew together." />}
      </Field>
      <span className="hint">Fixed brakes: at most 8 Bot messages per message from you, 3 per Bot, and 5 minutes of crew chatter, whether or not Dev mode is on.</span>
    </Sec>
  )
}

/** A dollar amount picked from presets (the current value is kept in the list when it is not one). */
function UsdSelect({ id, value, presets, onPick, hint }: { id: string; value: number; presets: number[]; onPick(n: number): void; hint: string }) {
  const list = presets.includes(value) ? presets : [...presets, value].sort((x, y) => x - y)
  return (
    <>
      <select id={id} value={value} onChange={(e) => void onPick(Number(e.target.value))}>
        {list.map((n) => <option key={n} value={n}>{`$${n} per hour`}</option>)}
      </select>
      <span className="hint">{hint}</span>
    </>
  )
}

/** Number field that commits on blur / Enter and refuses out-of-range values. */
function NumberInput({ id, value, min, max, int, unit, onCommit }: { id: string; value: number; min: number; max: number; int: boolean; unit: string; onCommit(n: number): void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const n = Number(draft)
  const bad = draft.trim() === '' || !Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))
  const commit = () => { if (bad) setDraft(String(value)); else if (n !== value) onCommit(n) }
  return (
    <div className="row gap">
      {unit && <span className="muted">{unit}</span>}
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={int ? 1 : 0.5} value={draft} aria-invalid={bad}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
    </div>
  )
}

const BOX_LABEL: Record<BoxState, { text: string; badge: string }> = {
  running: { text: 'Running', badge: 'ok' },
  stopped: { text: 'Asleep', badge: '' },
  absent: { text: 'Not created yet', badge: '' },
  unavailable: { text: 'Unavailable', badge: 'warn' },
}

/** Each Bot's sandbox box: state, refresh, reset. */
export function BotBoxes() {
  const { agents } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  if (bots.length === 0) return <EmptyState title="No Bots" />
  return <ul className="plain">{bots.map((a) => <BoxRow key={a.id} agent={a} />)}</ul>
}

function BoxRow({ agent }: { agent: Agent }) {
  const [box, setBox] = useState<BoxResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => { setErr(null); api.box(agent.id).then(setBox).catch((e) => { setErr(errText(e)); setBox(null) }) }, [agent.id])
  useEffect(load, [load])
  const reset = async () => {
    setBusy(true); setErr(null)
    try { await api.resetBox(agent.id); load() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const lab = box && BOX_LABEL[box.state]
  return (
    <li className="stack">
      <div className="row gap-3">
        <span className="grow item-title">{agent.name}</span>
        {lab ? <span className={`badge ${lab.badge}`}>{lab.text}</span> : !err && <Skeleton lines={1} />}
        <button className="btn sm" onClick={() => { setBox(null); load() }}>Refresh</button>
        <button className="btn sm danger" disabled={busy || box?.state === 'unavailable' || !box} aria-busy={busy} onClick={reset}>Reset</button>
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
    </li>
  )
}

/** Local vs remote server, with a live connection check against the server this app is using now. */
export function ServerSection() {
  const [remote, setRemote] = useState(false)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [cur, setCur] = useState<{ url: string; ms?: number; error?: string } | null>(null)
  const check = useCallback(async () => {
    setCur(null)
    try {
      const c = await getConnection()
      const t = performance.now()
      await api.settings()
      setCur({ url: c.url, ms: Math.round(performance.now() - t) })
    } catch (e) { setCur({ url: '', error: errText(e) }) }
  }, [])
  useEffect(() => {
    void check()
    window.desktop.getRemoteServer().then((r) => { if (r) { setRemote(true); setUrl(r.url); setToken(r.token) } }).catch((e) => setMsg({ kind: 'error', text: errText(e) }))
  }, [check])
  const run = async (fn: () => Promise<{ kind: 'ok' | 'error'; text: string }>) => {
    setBusy(true); setMsg(null)
    try { setMsg(await fn()) } catch (e) { setMsg({ kind: 'error', text: errText(e) }) } finally { setBusy(false) }
  }
  const test = () => run(async () => {
    const r = await window.desktop.testRemoteServer({ url, token })
    return r.ok ? { kind: 'ok', text: 'Connection OK' + (r.warning ? ` (warning: ${r.warning})` : '') } : { kind: 'error', text: r.error ?? 'Failed' }
  })
  const saveIt = () => run(async () => {
    await window.desktop.setRemoteServer(remote ? { url, token } : null)
    const warning = remote && /^http:\/\//i.test(url.trim()) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(url.trim()) ? ' Warning: plain http to a non-local host is not encrypted.' : ''
    return { kind: 'ok', text: 'Saved. Restart Boathouse to switch servers.' + warning }
  })
  return (
    <>
      <div className="field">
        <span className="item-title">Current server</span>
        {!cur ? <Skeleton lines={1} /> : cur.error
          ? <div className="error-text" role="alert">Not reachable: {cur.error}</div>
          : <div className="row gap"><span className="badge ok">Connected</span><span className="mono truncate">{cur.url}</span><span className="hint tnum">{cur.ms} ms</span></div>}
        <div><button className="btn sm" onClick={() => void check()}>Re-check</button></div>
      </div>
      <div className="field">
        <span className="item-title">Mode</span>
        <Segmented label="Server mode" value={remote ? 'remote' : 'local'} options={[{ value: 'local', label: 'Local (this computer)' }, { value: 'remote', label: 'Remote' }]} onChange={(v) => setRemote(v === 'remote')} />
        {remote && (
          <>
            <input aria-label="Server URL" placeholder="https://host.tailnet.ts.net" value={url} onChange={(e) => setUrl(e.target.value)} />
            <input aria-label="Server token" type="password" placeholder="Owner token (server.json on the host)" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          </>
        )}
        <div className="row gap-3">
          {remote && <button className="btn" disabled={busy || !url || !token} onClick={test}>Test connection</button>}
          <button className="btn primary" disabled={busy || (remote && (!url || !token))} onClick={saveIt}>Save</button>
        </div>
        {msg && <div className={msg.kind === 'error' ? 'error-text' : undefined} role={msg.kind === 'error' ? 'alert' : 'status'}>{msg.text}</div>}
      </div>
    </>
  )
}
