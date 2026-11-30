import { PERSISTENCE, REVIEWER_MODEL, type Agent, type ConciergeMode, type Effort, type Persistence, type ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, getConnection } from '../api'
import { BackgroundModelFix } from '../components/BackgroundModelFix'
import { ModelDetails } from '../components/ModelDetails'
import { LocalFallbackHint } from '../components/LocalFallbacks'
import { ModelPicker } from '../components/ModelPicker'
import { ChatGptPaste } from '../components/ChatGptPaste'
import { ExtLink } from '../components/ExtLink'
import { groupModels, modelName, modelOptions, ModelSelect, providersChanged, useProviders } from '../components/ModelSelect'
import { PluginSettings } from '../components/PluginSurfaces'
import { useApp } from '../context'
import { Banner, Dialog, Field, Segmented, Skeleton, Switch, Button } from '../ui'
import type { BackendView } from '@boathouse/protocol'
import { removeConfirmed, statusLabel, statusOf, switchTo, useBackends } from '../lib/backends'
import { PairWithHome } from '../plugins/devices/SettingsDevices'
import { AddPhoneDialog, JoinWithLink } from '../plugins/devices/JoinNodes'
import { ServeComputers } from '../plugins/devices/ServeComputers'
import { SettingRow, rowShown } from './settingRow'
import { billingShown, chatgptState, keyState, KEY_LINKS } from '../lib/providerStates'
import { shownError } from '../lib/visibility'
import { getWorkspace } from '../lib/workspace'
import { backgroundGroups } from '../lib/backgroundModel'
import { NumberInput, Sec, type Save } from './common'

const EFFORTS: Effort[] = ['low', 'medium', 'high']
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)

/** Default model. Every model choice comes from the server's provider list. */
export function ModelDefaults({ save }: { save: Save }) {
  const { settings, agents, devMode } = useApp()
  const { list } = useProviders()
  const own = agents.filter((a) => a.model && !a.archived).length
  const usable = list ? modelOptions(list) : []
  const cur = settings.model.includes(':') ? settings.model : `anthropic:${settings.model}`
  const label = (id: string) => (list ? modelName(list)(id) : undefined) ?? id.slice(id.indexOf(':') + 1)
  const nameOfModel = label
  return (
    <Sec title="Models">
      {list && usable.length > 0 && !usable.some((o) => o.id === cur) && <Banner kind="warn">Your main model is not connected. Pick another, or connect its provider below.</Banner>}
      {list && list.some((p) => p.models.some((m) => m.pays === 'plan')) && ([['Your main model', settings.model], ['Your background model', settings.reviewerModel]] as const).map(([name, id]) => (
        id.startsWith('openai:') && list.some((p) => p.models.some((m) => m.id === id && m.pays === 'key') && !p.models.some((m) => m.id === id && m.pays === 'plan')) && <Banner key={name} kind="warn">{name} ({label(id)}) is not on your ChatGPT plan, so it is billed to your API key.</Banner>
      ))}
      <SettingRow setting="models.default" label="Main model" desc="Used by every Bot that doesn't have its own model. Change a Bot's own model in its settings.">
        {(id) => (list ? <ModelSelect id={id} list={list} value={settings.model} label="Main model" onChange={(v) => save({ model: v })} /> : <Skeleton lines={1} />)}
      </SettingRow>
      {own > 0 && <p className="hint">{own === 1 ? '1 Bot uses its own model.' : `${own} Bots use their own model.`}</p>}
      <SettingRow setting="models.reviewer" label="Background model" desc="Does small jobs: titles, safety checks and the status line.">
        {(id) => (list ? <ModelPicker id={id} label="Background model" value={settings.reviewerModel} options={[{ id: REVIEWER_MODEL, label: "Automatic (matches your provider)" }]} groups={backgroundGroups(groupModels(list, devMode).map((g) => ({ ...g, options: g.options.filter((o) => o.id !== REVIEWER_MODEL) })))} nameOf={modelName(list)} onChange={(v) => save({ reviewerModel: v })} /> : <Skeleton lines={1} />)}
      </SettingRow>
      <LocalFallbackHint feature="background" />
    </Sec>
  )
}

/** Advanced: thinking effort. */
export function ModelsAdvanced({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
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

/** Dev, Plugins: per-model overrides (context window, price). */
export function ModelEngines({ save }: { save: Save }) {
  const { list } = useProviders()
  return (
    <section className="sec" aria-label="Models">
      <h2 className="sec-title">Models</h2>
      <ModelDetails list={list} save={save} />
    </section>
  )
}

/** Models page: which server runs models on this Mac. It decides where local models run, so everyone sees it. */
export function LocalModels() {
  const { reload } = useProviders()
  return <Sec title="Models on this Mac"><LocalBackends reload={reload} /></Sec>
}

/** Connect: Claude plan, ChatGPT plan and API keys, then (Dev mode) models on this Mac. */
export function ProvidersSec() {
  const { devMode } = useApp()
  const { list, reload } = useProviders()
  const empty = !!list && modelOptions(list).length === 0
  return (
    <Sec title="Connect" setting="models.providers">
      {empty && <Banner kind="warn">Nothing is connected yet, so your Bots can't reply. Sign in to Claude or ChatGPT below.</Banner>}
      <p className="hint">Connect at least one plan. A plan costs a flat monthly fee. Your Bots can use any model from what you connect.</p>
      <div className="stack provider-routes">
        <ChatGptPlan openaiKey={false} />
        <PluginSettings place="models" />
      </div>
    </Sec>
  )
}

const USAGE_URL = 'https://chatgpt.com/settings/usage'

/** ChatGPT subscription. The token is not an API key. */
function ChatGptPlan({ openaiKey }: { openaiKey: boolean }) {
  const { settings, patchSettings, devMode } = useApp()
  const [row, setRow] = useState<{ status: string; sharing: boolean; email?: string; manageUrl: string } | null>(null)
  const [busy, setBusy] = useState<'in' | 'out' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [pasteUrl, setPasteUrl] = useState<string | null>(null) // set when the server has no browser
  const load = useCallback(() => api.chatgpt().then(setRow).catch(() => setRow(null)), [])
  useEffect(() => { void load() }, [load])
  const run = async (kind: 'in' | 'out', fn: () => Promise<unknown>) => {
    setBusy(kind); setNote(null)
    try { const r = await fn(); if ((r as { step?: string } | undefined)?.step === 'open_url') setPasteUrl(String((r as { url: string }).url)); await load(); providersChanged() } catch (e) { setNote(shownError(errText(e), devMode)) } finally { setBusy(null) }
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
        {st.primary && <Button disabled={!!busy} loading={busy === 'in'} onClick={() => void run('in', () => api.connectApp('chatgpt', { step: 'start' }))} variant="primary" size="sm">{st.primary}</Button>}
        {st.kind === 'connected' && <ExtLink href={row?.manageUrl || USAGE_URL}>Manage usage</ExtLink>}
        {st.secondary && <Button disabled={!!busy} loading={busy === 'out'} onClick={() => void run('out', () => api.disconnectApp('chatgpt'))} variant="danger" size="sm">{st.secondary}</Button>}
      </div>
      {pasteUrl && st.kind !== 'connected' && <ChatGptPaste url={pasteUrl} onDone={() => { setPasteUrl(null); void load().then(providersChanged) }} onCancel={() => { setPasteUrl(null); void load() }} />}
      {billingShown(st, openaiKey) && (
        <SettingRow setting="models.plan-fallback" label="If my ChatGPT plan runs out" desc="Use my API key keeps replies going and bills the key. Stop pauses replies with a note instead of costing money.">
          {(id) => (
            <select id={id} value={settings.planOnly === true || settings.planFallback === false ? 'stop' : 'key'} onChange={(e) => { setNote(null); patchSettings(e.target.value === 'stop' ? { planFallback: false, planOnly: true } : { planFallback: true, planOnly: false }).catch((x) => setNote(shownError(errText(x), devMode))) }}>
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
  const { instance } = useApp()
  const [rows, setRows] = useState<{ id: string; label: string; installed: boolean; running: boolean }[] | null>(null)
  const [active, setActive] = useState('')
  const [url, setUrl] = useState('')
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
    api.saveLocalEndpoint(url.trim()).then(() => load()).catch((e) => setErr(errText(e)))
  }
  const status = (r: { installed: boolean; running: boolean }) => r.running ? 'Running' : r.installed ? 'Installed' : 'Not installed'
  return (
    <Field setting="models.local-backend" label={`Models on ${instance?.name ?? 'the server'}`}>
      {(id) => (
        <>
          <select id={id} aria-label={`Models on ${instance?.name ?? 'the server'}`} value={rows ? active : ''} disabled={!rows} onChange={(e) => pick(e.target.value)}>
            {!rows && <option value="">Checking…</option>}
            {rows?.map((r) => <option key={r.id} value={r.id}>{r.label} — {status(r)}</option>)}
          </select>
          <span className="hint">Local models run on whichever of these servers is running on this Mac.</span>
          {active === 'openai-compat' && (
            <div className="row gap">
              <input aria-label="Server address" className="grow" placeholder="http://127.0.0.1:8000/v1" value={url} onChange={(e) => setUrl(e.target.value)} />
              <Button onClick={saveUrl} size="sm">Save</Button>
            </div>
          )}
          {err && <div className="error-text" role="alert">{err}</div>}
        </>
      )}
    </Field>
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

/** Serving: every server this computer is paired to. Switching relaunches onto the chosen one; tokens stay in main and never reach this page. */
export function BackendsSection({ setting }: { setting?: string }) {
  const { list, status, refresh, reload } = useBackends()
  const [msg, setMsg] = useState<string | null>(null)
  const [pairing, setPairing] = useState(false)
  const [addPhone, setAddPhone] = useState(false)
  const [renaming, setRenaming] = useState<BackendView | null>(null)
  const [name, setName] = useState('')
  const w = getWorkspace()
  const run = async (f: () => Promise<string | undefined>) => { setMsg(null); const e = await f(); if (e) setMsg(e); reload() }
  const saveName = async () => {
    if (!renaming) return
    const r = await window.desktop.renameBackend!(renaming.id, name).catch((e) => ({ ok: false, error: errText(e) }))
    if (!r.ok) setMsg(r.error ?? 'Could not rename')
    setRenaming(null); reload()
  }
  return (
    <>
      <p className="hint">Serving: which Tabs server holds your chats and runs your Bots. Switching restarts the app.</p>
      <div className="row gap-3">
        {window.desktop.mintJoinBundle && <Button onClick={() => setAddPhone(true)} variant="primary" icon="plus">Add a phone</Button>}
        <Button onClick={() => setPairing(true)} icon="plus">Pair a new server</Button>
        <Button onClick={refresh} variant="ghost">Re-check</Button>
      </div>
      {window.desktop.localServing && <ServeComputers />}
      {w?.fallback && <Banner kind="warn">Working in the local workspace because your home server did not answer. Nothing here is saved to it.</Banner>}
      {list.map((b) => {
        const st = statusOf(status, b.id)
        return (
          <SettingRow key={b.id} setting={b.id === list[0]?.id ? setting : undefined} label={b.name} desc={b.kind === 'local' ? 'Local · this computer’s own server' : `Remote · ${b.url}`}>
            {b.active && <span className="badge ok">Active</span>}
            {b.active && !b.running && <span className="badge warn">Not reachable</span>}
            <span className={`badge ${st === 'online' ? 'ok' : st === 'offline' ? 'bad' : ''}`} aria-label={`${b.name}: ${statusLabel(st)}`}>{statusLabel(st)}</span>
            {!(b.active && b.running) && <Button size="sm" variant="primary" onClick={() => void run(() => switchTo(b, st))}>Switch</Button>}
            <Button size="sm" variant="ghost" onClick={() => { setName(b.name); setRenaming(b) }}>Rename</Button>
            {b.removable && <Button size="sm" variant="ghost" onClick={() => void run(() => removeConfirmed(b))}>Remove</Button>}
          </SettingRow>
        )
      })}
      {msg && <div className="error-text" role="alert">{msg}</div>}
      {pairing && <Dialog title="Pair a new server" size="md" onClose={() => { setPairing(false); reload(); refresh() }}><PairWithHome />{window.desktop.joinNodes && <JoinWithLink onDone={reload} />}</Dialog>}
      {addPhone && <AddPhoneDialog onClose={() => setAddPhone(false)} />}
      {renaming && (
        <Dialog title="Rename server" size="sm" onClose={() => setRenaming(null)} footer={<><Button variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={() => void saveName()}>Save</Button></>}>
          <Field label="Name">{(id) => <input id={id} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void saveName() }} />}</Field>
        </Dialog>
      )}
    </>
  )
}
