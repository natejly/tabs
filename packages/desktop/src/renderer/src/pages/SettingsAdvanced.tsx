import { PERSISTENCE, type Agent, type ConciergeMode, type Effort, type Persistence, type ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, getConnection } from '../api'
import { AddProvider, CustomProviderCard } from '../components/CustomProviders'
import { ModelDetails } from '../components/ModelDetails'
import { LocalFallbackHint } from '../components/LocalFallbacks'
import { ModelPicker } from '../components/ModelPicker'
import { ExtLink } from '../components/ExtLink'
import { groupModels, modelName, modelOptions, ModelSelect, providersChanged, useProviders } from '../components/ModelSelect'
import { PluginSettings } from '../components/PluginSurfaces'
import { useApp } from '../context'
import { Banner, Field, Segmented, Skeleton, Switch } from '../ui'
import { QuickChecks } from './SettingsVoice'
import { SettingRow, rowShown } from './settingRow'
import { billingShown, chatgptState, keyState, KEY_LINKS } from '../lib/providerStates'
import { shownError } from '../lib/visibility'
import { Sec, type Save } from './common'

const EFFORTS: Effort[] = ['low', 'medium', 'high']
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)

/** Main and Background model, then Quick checks. Every model choice comes from the server's provider list. */
export function ModelDefaults({ save }: { save: Save }) {
  const { settings, devMode } = useApp()
  const { list } = useProviders()
  const usable = list ? modelOptions(list) : []
  const cur = settings.model.includes(':') ? settings.model : `anthropic:${settings.model}`
  const label = (id: string) => (list ? modelName(list)(id) : undefined) ?? id.slice(id.indexOf(':') + 1)
  return (
    <Sec title="Models">
      {list && usable.length > 0 && !usable.some((o) => o.id === cur) && <Banner kind="warn">Your main model is not connected. Pick another, or connect its provider above.</Banner>}
      {list && list.some((p) => p.models.some((m) => m.pays === 'plan')) && ([['Your main model', settings.model], ['Your background model', settings.reviewerModel]] as const).map(([name, id]) => (
        id.startsWith('openai:') && list.some((p) => p.models.some((m) => m.id === id && m.pays === 'key') && !p.models.some((m) => m.id === id && m.pays === 'plan')) && <Banner key={name} kind="warn">{name} ({label(id)}) is not on your ChatGPT plan, so it is billed to your API key.</Banner>
      ))}
      <SettingRow setting="models.default" label="Main model" desc="The model your Bots use to chat and do their work, unless a Bot has its own.">
        {(id) => (list ? <ModelSelect id={id} list={list} value={settings.model} label="Main model" onChange={(v) => save({ model: v })} /> : <Skeleton lines={1} />)}
      </SettingRow>
      {/* TODO(feat/one-background-model): that PR renames reviewerModel's label and may remove the quick-checks switch; re-check this block when it merges. */}
      <SettingRow setting="models.reviewer" label="Background model" desc="Quietly does the small jobs: chat titles, memory, summaries and the second look at risky actions.">
        {(id) => (list ? <ModelPicker id={id} label="Background model" value={settings.reviewerModel} options={[]} groups={groupModels(list, devMode)} nameOf={modelName(list)} onChange={(v) => save({ reviewerModel: v })} /> : <Skeleton lines={1} />)}
      </SettingRow>
      <LocalFallbackHint feature="background" />
      <QuickChecks save={save} part="switch" setting="models.quick-checks" />
      {rowShown('models.quick-model', devMode) && <QuickChecks save={save} part="model" setting="models.quick-model" />}
    </Sec>
  )
}

/** One overrides list for the Bots: each Bot's own model with a per-row Reset, and a link to its schedule in the Bot editor. */
export function BotOverrides() {
  const { agents, refreshAgents } = useApp()
  const { list } = useProviders()
  const [err, setErr] = useState<string | null>(null)
  const over = agents.filter((a) => a.kind === 'bot' && a.model)
  const setBot = (a: Agent, model: string) => {
    setErr(null)
    api.updateAgent(a.id, { model }).then(refreshAgents).catch((e) => setErr(errText(e)))
  }
  return (
    <Sec title="Bot models" setting="models.per-bot">
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {over.length === 0 && <p className="hint">Every Bot uses the default model.</p>}
      {over.map((a) => (
        <SettingRow key={a.id} label={a.name}>
          <span className="row gap">
            {list
              ? <ModelSelect list={list} value={a.model ?? ''} none="Use default" label={`${a.name} model`} onChange={(v) => setBot(a, v)} />
              : <span className="hint">{a.model}</span>}
            <button type="button" className="btn sm ghost" aria-label={`Reset ${a.name} to the default model`} onClick={() => setBot(a, '')}>Reset</button>
          </span>
        </SettingRow>
      ))}
      <p className="hint">To give a Bot its own model, open the Bot and choose a model there. Schedules and check-ins are set in the Bot too.</p>
    </Sec>
  )
}

/** Rows for the Models & accounts "More" group: backup model and thinking effort. */
export function ModelsMore({ save }: { save: Save }) {
  const { settings, devMode } = useApp()
  const { list } = useProviders()
  return (
    <>
      <SettingRow setting="models.fallback" label="Backup model" desc="Used once if the main model is down.">
        {(id) => (list ? <ModelPicker id={id} label="Backup model" value={settings.fallbackModel ?? ''} options={[{ id: '', label: 'None' }]} groups={groupModels(list, devMode)} nameOf={modelName(list)} onChange={(v) => save({ fallbackModel: v })} /> : <Skeleton lines={1} />)}
      </SettingRow>
      <SettingRow setting="models.effort" label="Thinking effort" desc="Higher thinks longer and costs more.">
        {(id) => (
          <select id={id} value={settings.effort} onChange={(e) => save({ effort: e.target.value as Effort })}>
            {EFFORTS.map((x) => <option key={x} value={x}>{cap(x)}</option>)}
          </select>
        )}
      </SettingRow>
    </>
  )
}

/** Dev: which model writes the activity line (blank = the Background model). */
export function ActivityModelRow({ save }: { save: Save }) {
  const { settings, devMode } = useApp()
  const { list } = useProviders()
  if (!settings.activity.enabled || !rowShown('models.activity-model', devMode)) return null
  return (
    <Sec title="Activity line">
      <SettingRow setting="models.activity-model" label="Activity line model" desc="Which model writes the status line. Automatic uses the Background model.">
        {(id) => (list
          ? <ModelPicker id={id} label="Activity line model" value={settings.activity.model} options={[{ id: '', label: 'Automatic' }]} groups={groupModels(list, devMode)} nameOf={modelName(list)} onChange={(v) => save({ activity: { ...settings.activity, model: v } })} />
          : <Skeleton lines={1} />)}
      </SettingRow>
    </Sec>
  )
}

/** Dev, Engines & plugins: per-model overrides and the local model server. */
export function ModelEngines({ save }: { save: Save }) {
  const { list, reload } = useProviders()
  return (
    <section className="sec" aria-label="Models">
      <h2 className="sec-title">Models</h2>
      <ModelDetails list={list} save={save} />
      <LocalBackends reload={reload} />
    </section>
  )
}

/** Connect: Claude plan, ChatGPT plan and API keys, then (Dev mode) models on this Mac. */
export function ProvidersSec() {
  const { devMode } = useApp()
  const { list, reload } = useProviders()
  const empty = !!list && modelOptions(list).length === 0
  const keys = list?.filter((p) => p.id !== 'local' && p.id !== 'claude-cli') ?? []
  return (
    <Sec title="Connect" setting="models.providers">
      {empty && <Banner kind="warn">Nothing is connected yet, so your Bots can't reply. Connect a plan or add a key below.</Banner>}
      <p className="hint">Connect at least one. A plan costs a flat monthly fee and is the easy start; an API key pays per use and works with every model. Your Bots can use any model from what you connect.</p>
      <div className="stack provider-routes">
        <PluginSettings place="models" />
        <ChatGptPlan openaiKey={!!list?.find((p) => p.id === 'openai')?.source} />
        <div className="card" role="group" aria-label="API keys">
          <strong>API keys</strong>
          <p className="hint">Pay for what you use with a key from a provider.</p>
          {!list ? <Skeleton lines={3} /> : (
            <div className="key-rows">
              {keys.map((p) => (p.custom ? <CustomProviderCard key={p.id} p={p} reload={reload} /> : <KeyRow key={p.id} p={p} reload={reload} dev={devMode} />))}
            </div>
          )}
          {list && <AddProvider reload={reload} />}
          <p className="hint">Keys are stored encrypted on this computer and never shown again.</p>
        </div>
      </div>
    </Sec>
  )
}

/** Long replies kept as files. */
export function SaveLongReplies() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => { api.libraryAutoSave().then((s) => setOn(s.autoSave)).catch(() => setOn(null)) }, [])
  if (on === null) return null
  const set = (v: boolean) => { setOn(v); api.setLibraryAutoSave(v).catch(() => setOn(!v)) }
  return (
    <SettingRow setting="models.save-long-replies" label="Save long replies as files">
      <Switch checked={on} label="Save long replies as files" onChange={set} />
    </SettingRow>
  )
}

const USAGE_URL = 'https://chatgpt.com/settings/usage'

/** ChatGPT subscription. The token is not an API key. */
function ChatGptPlan({ openaiKey }: { openaiKey: boolean }) {
  const { settings, patchSettings, devMode } = useApp()
  const [row, setRow] = useState<{ status: string; sharing: boolean; email?: string; manageUrl: string } | null>(null)
  const [busy, setBusy] = useState<'in' | 'out' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(() => api.chatgpt().then(setRow).catch(() => setRow(null)), [])
  useEffect(() => { void load() }, [load])
  const run = async (kind: 'in' | 'out', fn: () => Promise<unknown>) => {
    setBusy(kind); setNote(null)
    try { await fn(); await load(); providersChanged() } catch (e) { setNote(shownError(errText(e), devMode)) } finally { setBusy(null) }
  }
  const st = chatgptState(row, busy === 'in')
  return (
    <div className="card" role="group" aria-label="ChatGPT plan" data-setting="models.chatgpt-plan">
      <div className="row gap">
        <strong className="grow">ChatGPT plan</strong>
        <span className={`badge ${st.badge.cls}`.trim()}>{st.badge.text}</span>
      </div>
      <p className="hint">Use your ChatGPT subscription.</p>
      {st.line && <p className="hint">{st.line}</p>}
      {st.pending && <p className="hint" role="status">{st.pending}</p>}
      <div className="row gap">
        {st.primary && <button className="btn sm primary" disabled={!!busy} aria-busy={busy === 'in'} onClick={() => void run('in', () => api.connectApp('chatgpt', { step: 'start' }))}>{st.primary}</button>}
        {st.kind === 'connected' && <ExtLink href={row?.manageUrl || USAGE_URL}>Manage usage</ExtLink>}
        {st.secondary && <button className="btn sm ghost danger" disabled={!!busy} aria-busy={busy === 'out'} onClick={() => void run('out', () => api.disconnectApp('chatgpt'))}>{st.secondary}</button>}
      </div>
      {billingShown(st, openaiKey) && (
        <SettingRow setting="models.plan-fallback" label="If my ChatGPT plan runs out" desc="Use my API key keeps replies going and bills the key. Stop pauses replies with a note instead of costing money.">
          {(id) => (
            <select id={id} value={settings.planOnly === true || settings.planFallback === false ? 'stop' : 'key'} onChange={(e) => void patchSettings(e.target.value === 'stop' ? { planFallback: false, planOnly: true } : { planFallback: true, planOnly: false })}>
              <option value="key">Use my API key</option>
              <option value="stop">Stop</option>
            </select>
          )}
        </SettingRow>
      )}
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
    <Field setting="models.local-backend" label="Models on this Mac">
      {(id) => (
        <>
          <select id={id} aria-label="Models on this Mac" value={rows ? active : ''} disabled={!rows} onChange={(e) => pick(e.target.value)}>
            {!rows && <option value="">Checking…</option>}
            {rows?.map((r) => <option key={r.id} value={r.id}>{r.label} — {status(r)}</option>)}
          </select>
          <span className="hint">The running server is used for local models.</span>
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

/** One compact row per key provider. Keys live encrypted on the server; the app only ever sees the last 4 characters. */
function KeyRow({ p, reload, dev }: { p: ProviderInfo; reload(): Promise<unknown>; dev: boolean }) {
  const [editing, setEditing] = useState(false)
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
  const k = keyState(p, dev)
  const link = KEY_LINKS[p.id]
  const origin = k.origin ?? (p.source === 'settings' ? 'Saved in Boathouse' : null)
  const meta = [k.line && <>Key ending in <span className="mono">{p.last4}</span></>, origin].filter(Boolean)
    .flatMap((x, i) => (i ? [' · ', x] : [x]))
  return (
    <div className="key-row" role="group" aria-label={p.name}>
      <div className="row gap">
        <strong className="grow">{p.name}</strong>
        <span className={`badge ${k.badge.cls}`.trim()}>{k.badge.text}</span>
      </div>
      {k.error && <div className="error-text" role="alert">{errText(k.error)}</div>}
      {editing ? (
        <div className="row gap">
          <input aria-label={`${p.name} API key`} type="password" autoComplete="off" className="grow" placeholder="Paste API key" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="btn sm primary" disabled={busy || key.trim().length < 8} aria-busy={busy} onClick={() => run(() => api.setProviderKey(p.id, key.trim()), 'Key saved')}>Save</button>
          <button className="btn sm ghost" onClick={() => { setEditing(false); setKey('') }}>Cancel</button>
        </div>
      ) : (
        <div className="key-line">
          {meta && <div className="hint key-meta">{meta}</div>}
          <div className="key-actions">
            {!k.hasKey && link && <ExtLink href={link}>Get a key</ExtLink>}
            <button className="btn sm" disabled={busy} onClick={() => setEditing(true)}>{k.primary}</button>
            {k.hasKey && k.canRemove && <button className="btn sm ghost danger" disabled={busy} onClick={() => run(() => api.removeProvider(p.id), 'Key removed')}>Remove</button>}
            {k.hasKey && <button className="btn sm" disabled={busy} aria-busy={busy} onClick={test}>Test</button>}
          </div>
        </div>
      )}
      {note && <div className={note.ok ? 'hint' : 'error-text'} role={note.ok ? 'status' : 'alert'}>{note.text}</div>}
    </div>
  )
}

const CONCIERGE: { id: ConciergeMode; label: string; hint: string }[] = [
  { id: 'off', label: 'Off', hint: 'The main Bot answers everything itself.' },
  { id: 'suggest', label: 'Suggest only', hint: 'The main Bot proposes a Bot or crew for your request and asks you to confirm.' },
  { id: 'auto', label: 'Auto', hint: 'The main Bot hands requests to the best Bot or crew and shows an "→ Asked Budget" card.' },
]

/** Advanced › Agent loop: per-turn round limits and the crew cost brakes. Daily spend caps live in Usage › Daily limits. */
export function LimitsPage({ save }: { save: Save }) {
  const { settings } = useApp()
  const l = settings.loop, c = settings.crew
  const num = (setting: string, label: string, hint: string, value: number, min: number, max: number, int: boolean, commit: (n: number) => void, unit = '') => (
    <Field setting={setting} label={label}>
      {(id) => (
        <>
          <NumberInput id={id} value={value} min={min} max={max} int={int} unit={unit} onCommit={commit} />
          <span className="hint">{hint}</span>
        </>
      )}
    </Field>
  )
  return (
    <Sec title="Agent loop">
      {num('limits.max-steps', 'Max steps per turn', 'Model rounds (each may call tools) before a turn stops.', l.maxRounds, 1, 200, true, (n) => save({ loop: { ...l, maxRounds: n } }))}
      <Field setting="limits.persistence" label="Persistence">
        {(id) => (
          <>
            <select id={id} value={l.persistence} onChange={(e) => void save({ loop: { ...l, persistence: e.target.value as Persistence } })}>
              {PERSISTENCE.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
            </select>
            <span className="hint">How hard a Bot keeps trying other routes before it gives up.</span>
          </>
        )}
      </Field>
      {num('limits.subagent-steps', 'Max steps per subagent', 'Rounds a subagent may run.', l.subagentMaxRounds, 1, 100, true, (n) => save({ loop: { ...l, subagentMaxRounds: n } }))}
      {num('limits.subagent-parallel', 'Parallel subagents', 'How many subagents one turn may run at once.', l.subagentMaxConcurrent, 1, 10, true, (n) => save({ loop: { ...l, subagentMaxConcurrent: n } }))}
      {num('limits.job-stall', 'Job stall', 'Wake the Bot when a background job\'s log has not grown for this long.', l.jobStallMin, 1, 240, true, (n) => save({ loop: { ...l, jobStallMin: n } }), 'min')}
      <span className="item-title">Crew</span>
      <Field setting="limits.crew-cost-cap" label="Cost cap per owner message">
        {(id) => (
          <>
            <NumberInput id={id} value={c.costCapUsd} min={0.01} max={1000} int={false} unit="$" onCommit={(n) => save({ crew: { ...c, costCapUsd: n } })} />
            <span className="hint">A crew thread stops and says it is paused once the Bots in it have spent this much on one of your messages.</span>
          </>
        )}
      </Field>
      <Field setting="limits.concierge" label="Concierge routing">
        {(id) => (
          <>
            <select id={id} value={c.concierge} onChange={(e) => void save({ crew: { ...c, concierge: e.target.value as ConciergeMode } })}>
              {CONCIERGE.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <ul className="hint plain">{CONCIERGE.map((m) => <li key={m.id}><strong>{m.label}.</strong> {m.hint}</li>)}</ul>
          </>
        )}
      </Field>
      <Field setting="limits.bot-hourly" label="Bot-started chats, per crew, per hour">
        {(id) => <UsdSelect id={id} value={c.botHourlyUsd} presets={[0.25, 0.5, 1, 2, 5]} onPick={(n) => save({ crew: { ...c, botHourlyUsd: n } })} hint="How much a quiet crew may spend in an hour on chats a Bot starts." />}
      </Field>
      <Field setting="limits.bot-global-hourly" label="Bot-to-Bot chats, all crews, per hour">
        {(id) => <UsdSelect id={id} value={c.botGlobalHourlyUsd} presets={[1, 3, 5, 10, 20]} onPick={(n) => save({ crew: { ...c, botGlobalHourlyUsd: n } })} hint="The same limit across every crew together." />}
      </Field>
      <span className="hint">Fixed brakes: at most 16 Bot messages per message from you, 6 per Bot, and 5 minutes of crew chatter.</span>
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

/** Local vs remote server, with a live connection check against the server this app is using now. */
export function ServerSection({ setting }: { setting?: string }) {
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
    return r.ok ? { kind: 'ok', text: 'Connection OK' + (r.warning ? ` (warning: ${r.warning})` : '') } : { kind: 'error', text: errText(r.error ?? 'Failed') }
  })
  const saveIt = () => run(async () => {
    await window.desktop.setRemoteServer(remote ? { url, token } : null)
    const warning = remote && /^http:\/\//i.test(url.trim()) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(url.trim()) ? ' Warning: plain http to a non-local host is not encrypted.' : ''
    return { kind: 'ok', text: 'Saved. Restart Boathouse to switch servers.' + warning }
  })
  return (
    <>
      <div className="field" data-setting={setting}>
        <span className="item-title">Current server</span>
        {!cur ? <Skeleton lines={1} /> : cur.error
          ? <div className="error-text" role="alert">Not reachable: {errText(cur.error)}</div>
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
