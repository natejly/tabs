import { PERSISTENCE, REVIEWER_MODEL, type Agent, type ConciergeMode, type Effort, type ModelCatalogStatus, type Persistence, type ProviderInfo } from '@boathouse/protocol'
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
import { Banner, Dialog, Field, Segmented, Select, Skeleton, Switch, Button } from '../ui'
import type { BackendView } from '@boathouse/protocol'
import { removeConfirmed, statusLabel, statusOf, switchTo, useBackends } from '../lib/backends'
import { PairWithHome } from '../plugins/devices/SettingsDevices'
import { AddPhoneDialog } from '../plugins/devices/JoinNodes'
import { ServeComputers } from '../plugins/devices/ServeComputers'
import { Environments } from '../plugins/devices/Environments'
import { SettingRow, rowShown } from './settingRow'
import { billingShown, chatgptState, keyState, KEY_LINKS } from '../lib/providerStates'
import { shownError } from '../lib/visibility'
import { getWorkspace } from '../lib/workspace'
import { backgroundGroups } from '../lib/backgroundModel'
import { Sec, type Save } from './common'
import { t } from '../../../shared/i18n'
import { applyPreset, HOSTED_PRESETS, parseModelIds, presetFor } from '../lib/hostedPresets'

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
    <Sec title={t('Models')}>
      {list && usable.length > 0 && !usable.some((o) => o.id === cur) && <Banner kind="warn">{t('Your main model is not connected. Pick another, or connect its provider below.')}</Banner>}
      {list && list.some((p) => p.models.some((m) => m.pays === 'plan')) && ([['Your main model', settings.model], ['Your background model', settings.reviewerModel]] as const).map(([name, id]) => (
        id.startsWith('openai:') && list.some((p) => p.models.some((m) => m.id === id && m.pays === 'key') && !p.models.some((m) => m.id === id && m.pays === 'plan')) && <Banner key={name} kind="warn">{t('{name} ({v1}) is not on your ChatGPT plan, so it is billed to your API key.', { name, v1: label(id) })}</Banner>
      ))}
      <SettingRow setting="models.default" label={t('Main model')} desc={t('Used by every Bot that doesn\'t have its own model. Change a Bot\'s own model in its settings.')}>
        {(id) => (list ? <ModelSelect id={id} list={list} value={settings.model} label={t('Main model')} onChange={(v) => save({ model: v })} /> : <Skeleton lines={1} />)}
      </SettingRow>
      {own > 0 && <p className="hint">{own === 1 ? t('1 Bot uses its own model.') : `${own} Bots use their own model.`}</p>}
      <SettingRow setting="models.reviewer" label={t('Background model')} desc={t('Does small jobs: titles, safety checks and the status line.')}>
        {(id) => (list ? <ModelPicker id={id} label={t('Background model')} value={settings.reviewerModel} options={[{ id: REVIEWER_MODEL, label: t('Automatic (matches your provider)') }]} groups={backgroundGroups(groupModels(list, devMode).map((g) => ({ ...g, options: g.options.filter((o) => o.id !== REVIEWER_MODEL) })))} nameOf={modelName(list)} onChange={(v) => save({ reviewerModel: v })} /> : <Skeleton lines={1} />)}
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
      <SettingRow setting="models.effort" label={t('Thinking effort')} desc={t('Higher thinks longer and costs more.')}>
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
    <section className="sec" aria-label={t('Models')}>
      <h2 className="sec-title">{t('Models')}</h2>
      <ModelDetails list={list} save={save} />
    </section>
  )
}

/** Models page: which server runs models on this Mac. It decides where local models run, so everyone sees it. */
export function LocalModels() {
  const { reload } = useProviders()
  return <Sec title={t('Models on this Mac')}><LocalBackends reload={reload} /></Sec>
}

/** Connect: Claude plan, ChatGPT plan and API keys, then (Dev mode) models on this Mac. */
export function ProvidersSec() {
  const { devMode } = useApp()
  const { list, reload } = useProviders()
  const empty = !!list && modelOptions(list).length === 0
  return (
    <Sec title={t('Connect')} setting="models.providers">
      {empty && <Banner kind="warn">{t('Nothing is connected yet, so your Bots can\'t reply. Sign in to Claude or ChatGPT below.')}</Banner>}
      <p className="hint">{t('Connect at least one plan. A plan costs a flat monthly fee. Your Bots can use any model from what you connect.')}</p>
      <div className="stack provider-routes">
        <ChatGptPlan openaiKey={false} />
        <PluginSettings place="models" />
      </div>
      <ModelList reload={reload} />
    </Sec>
  )
}

/** Where the Claude model list came from, and the owner's "Refresh models": new models show up without an app update. */
function ModelList({ reload }: { reload: () => Promise<void> }) {
  const [st, setSt] = useState<ModelCatalogStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => { void api.modelCatalog().then(setSt, () => undefined) }, [])
  const refresh = async () => {
    setBusy(true); setNote(null)
    try { setSt(await api.refreshModels()); await reload() } catch (e) { setNote(errText(e)) } finally { setBusy(false) }
  }
  const when = st?.at ? new Date(st.at).toLocaleString() : ''
  const from = !st ? t('Claude models are listed by Anthropic, not by the app.')
    : st.source === 'api' ? t('{count} Claude models, listed by Anthropic. Updated {when}.', { count: st.count, when })
    : st.source === 'cli' ? t('{count} Claude models, from the Claude CLI and the built-in list. Updated {when}.', { count: st.count, when })
    : t('Using the built-in list of Claude models. Sign in to Claude, then refresh.')
  const why = note ?? st?.error
  return (
    <SettingRow setting="models.refresh" label={t('Model list')} desc={why ? `${from} ${t('The last refresh did not work: {why}', { why })}` : from}>
      <Button size="sm" disabled={busy} loading={busy} onClick={() => void refresh()}>{t('Refresh models')}</Button>
    </SettingRow>
  )
}

const USAGE_URL = 'https://chatgpt.com/settings/usage'

/** ChatGPT subscription. The token is not an API key. */
function ChatGptPlan({ openaiKey }: { openaiKey: boolean }) {
  const { settings, patchSettings, devMode } = useApp()
  const [row, setRow] = useState<{ status: string; viaCodex?: boolean; sharing: boolean; email?: string; manageUrl: string } | null>(null)
  const [busy, setBusy] = useState<'in' | 'out' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [pasteUrl, setPasteUrl] = useState<string | null>(null) // set when the server has no browser
  const [checkFailed, setCheckFailed] = useState(false)
  const load = useCallback(() => {
    setCheckFailed(false)
    return api.chatgpt().then(setRow).catch(() => { setRow(null); setCheckFailed(true) })
  }, [])
  useEffect(() => { void load() }, [load])
  const run = async (kind: 'in' | 'out', fn: () => Promise<unknown>) => {
    setBusy(kind); setNote(null)
    try { const r = await fn(); if ((r as { step?: string } | undefined)?.step === 'open_url') setPasteUrl(String((r as { url: string }).url)); await load(); providersChanged() } catch (e) { setNote(shownError(errText(e), devMode)) } finally { setBusy(null) }
  }
  const st = chatgptState(row, busy === 'in')
  return (
    <div className="card" role="group" aria-label={t('ChatGPT plan')} data-setting="models.chatgpt-plan">
      <div className="row gap">
        <strong className="grow">{t('ChatGPT plan')}</strong>
        <span className={`badge ${st.badge.cls}`.trim()}>{st.badge.text}</span>
      </div>
      <p className="hint">{t('Use your ChatGPT subscription.')}</p>
      {st.line && <p className="hint">{st.line}</p>}
      {st.pending && <p className="hint" role="status">{st.pending}</p>}
      <div className="row gap">
        {checkFailed && <Button size="sm" onClick={() => void load()}>{t('Retry')}</Button>}
        {row && st.primary && <Button disabled={!!busy} loading={busy === 'in'} onClick={() => void run('in', () => api.connectApp('chatgpt', { step: 'start' }))} variant="primary" size="sm">{st.primary}</Button>}
        {st.kind === 'connected' && <ExtLink href={row?.manageUrl || USAGE_URL}>{t('Manage usage')}</ExtLink>}
        {st.secondary && <Button disabled={!!busy} loading={busy === 'out'} onClick={() => void run('out', () => api.disconnectApp('chatgpt'))} variant="danger" size="sm">{st.secondary}</Button>}
      </div>
      {pasteUrl && st.kind !== 'connected' && <ChatGptPaste url={pasteUrl} onDone={() => { setPasteUrl(null); void load().then(providersChanged) }} onCancel={() => { setPasteUrl(null); void load() }} />}
      {billingShown(st, openaiKey) && (
        <SettingRow setting="models.plan-fallback" label={t('If my ChatGPT plan runs out')} desc={t('Use my API key keeps replies going and bills the key. Stop pauses replies with a note instead of costing money.')}>
          {(id) => (
            <select id={id} value={settings.planOnly === true || settings.planFallback === false ? 'stop' : 'key'} onChange={(e) => { setNote(null); patchSettings(e.target.value === 'stop' ? { planFallback: false, planOnly: true } : { planFallback: true, planOnly: false }).catch((x) => setNote(shownError(errText(x), devMode))) }}>
              <option value="key">{t('Use my API key')}</option>
              <option value="stop">{t('Stop')}</option>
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
  const [key, setKey] = useState('')
  const [last4, setLast4] = useState('')
  const [ids, setIds] = useState('')
  const load = useCallback(() => {
    api.localRuntimes().then((r) => { setRows(r.runtimes); setActive(r.active); setUrl(r.endpoint); setLast4(r.last4 ?? ''); setIds((r.models ?? []).join(', ')); setKey(''); setErr(null); return reload() }).catch((e) => setErr(errText(e)))
  }, [reload])
  useEffect(() => { load() }, [load])
  const pick = (id: string) => {
    setActive(id)
    api.setCapability('local-runtime', id).then(() => load()).catch((e) => setErr(errText(e)))
  }
  const saveUrl = () => {
    api.saveLocalEndpoint(url.trim(), key.trim() || undefined, parseModelIds(ids)).then(() => load()).catch((e) => setErr(errText(e)))
  }
  const status = (r: { installed: boolean; running: boolean }) => r.running ? 'Running' : r.installed ? 'Installed' : 'Not installed'
  return (
    <Field setting="models.local-backend" label={`Models on ${instance?.name ?? 'the server'}`}>
      {(id) => (
        <>
          <select id={id} aria-label={`Models on ${instance?.name ?? 'the server'}`} value={rows ? active : ''} disabled={!rows} onChange={(e) => pick(e.target.value)}>
            {!rows && <option value="">{t('Checking…')}</option>}
            {rows?.map((r) => <option key={r.id} value={r.id}>{r.label} — {status(r)}</option>)}
          </select>
          <span className="hint">{t('Local models run on whichever of these servers is running on this Mac.')}</span>
          {active === 'openai-compat' && (
            <>
              <Select label={t('Preset')} value={presetFor(url)} options={HOSTED_PRESETS.map((p) => ({ value: p.id, label: t(p.label) }))} onChange={(v) => setUrl(applyPreset(v, url))} />
              <div className="row gap">
                <input aria-label={t('Server address')} className="grow" placeholder={t('http://127.0.0.1:8000/v1')} value={url} onChange={(e) => setUrl(e.target.value)} />
                <Button onClick={saveUrl} size="sm">{t('Save')}</Button>
              </div>
              <input aria-label={t('API key')} type="password" autoComplete="off" placeholder={last4 ? `${t('Key saved, ends in')} ${last4}` : t('API key (optional)')} value={key} onChange={(e) => setKey(e.target.value)} />
              <input aria-label={t('Model ids')} placeholder={t('Model ids, separated by commas')} value={ids} onChange={(e) => setIds(e.target.value)} />
              <span className="hint">{t('A blank key keeps the saved key. Ids you type are added to the ones the server lists.')}</span>
            </>
          )}
          {err && <div className="error-text" role="alert">{err}</div>}
        </>
      )}
    </Field>
  )
}

const CONCIERGE: { id: ConciergeMode; label: string; hint: string }[] = [
  { id: 'off', get label() { return t('Off') }, get hint() { return t('The main Bot answers everything itself.') } },
  { id: 'suggest', get label() { return t('Suggest only') }, get hint() { return t('The main Bot proposes a Bot or crew for your request and asks you to confirm.') } },
  { id: 'auto', get label() { return t('Auto') }, get hint() { return t('The main Bot hands requests to the best Bot or crew and shows an "→ Asked Budget" card.') } },
]

/** Advanced › Agent loop: persistence and crew routing. Round and crew cost brakes are fixed in code; daily spend caps live in Usage › Daily limits. */
export function LimitsPage({ save }: { save: Save }) {
  const { settings } = useApp()
  const l = settings.loop, c = settings.crew
  return (
    <Sec title={t('Agent loop')}>
      <Field setting="limits.persistence" label={t('Persistence')}>
        {(id) => (
          <>
            <select id={id} value={l.persistence} onChange={(e) => void save({ loop: { ...l, persistence: e.target.value as Persistence } })}>
              {PERSISTENCE.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
            </select>
            <span className="hint">{t('How hard a Bot keeps trying other routes before it gives up.')}</span>
          </>
        )}
      </Field>
      <span className="item-title">{t('Crew')}</span>
      <Field setting="limits.concierge" label={t('Concierge routing')}>
        {(id) => (
          <>
            <select id={id} value={c.concierge} onChange={(e) => void save({ crew: { ...c, concierge: e.target.value as ConciergeMode } })}>
              {CONCIERGE.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <ul className="hint plain">{CONCIERGE.map((m) => <li key={m.id}><strong>{m.label}.</strong> {m.hint}</li>)}</ul>
          </>
        )}
      </Field>
    </Sec>
  )
}

/** Thin client: with a paired server active, this Mac never starts or falls back to its own server. Applies at the next launch. */
function RemoteOnlyRow() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => { void window.desktop.getRemoteOnly?.().then(setOn).catch(() => setOn(false)) }, [])
  if (on === null) return null
  return (
    <SettingRow setting="health.remote-only" label={t('Use only the paired server')} desc={t('Never start or fall back to this Mac\'s own server. If the paired server is down, Tabs keeps retrying. Applies the next time Tabs starts.')}>
      {() => <Switch label={t('Use only the paired server')} checked={on} onChange={(v) => { setOn(v); void window.desktop.setRemoteOnly!(v) }} />}
    </SettingRow>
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
      <p className="hint">{t('Serving: which Tabs server holds your chats and runs your Bots. Switching restarts the app.')}</p>
      <div className="row gap-3">
        {window.desktop.mintJoinBundle && <Button onClick={() => setAddPhone(true)} variant="primary" icon="plus">{t('Add a phone')}</Button>}
        <Button onClick={() => setPairing(true)} icon="plus">{t('Pair a new server')}</Button>
        <Button onClick={refresh} variant="ghost">{t('Re-check')}</Button>
      </div>
      {window.desktop.setRemoteOnly && list.some((b) => b.kind === 'remote' && b.active) && <RemoteOnlyRow />}
      {window.desktop.localServing && <ServeComputers />}
      {w?.fallback && <Banner kind="warn">{t('Working in the local workspace because your home server did not answer. Nothing here is saved to it.')}</Banner>}
      {list.map((b) => {
        const st = statusOf(status, b.id)
        return (
          <SettingRow key={b.id} setting={b.id === list[0]?.id ? setting : undefined} label={b.name} desc={b.kind === 'local' ? t('Local · this computer’s own server') : `Remote · ${b.url}`}>
            {b.active && <span className="badge ok">{t('Active')}</span>}
            {b.active && !b.running && <span className="badge warn">{t('Not reachable')}</span>}
            <span className={`badge ${st === 'online' ? 'ok' : st === 'offline' ? 'bad' : ''}`} aria-label={`${b.name}: ${statusLabel(st)}`}>{statusLabel(st)}</span>
            {!(b.active && b.running) && <Button size="sm" variant="primary" onClick={() => void run(() => switchTo(b, st))}>{t('Switch')}</Button>}
            <Button size="sm" variant="ghost" onClick={() => { setName(b.name); setRenaming(b) }}>{t('Rename')}</Button>
            {b.removable && <Button size="sm" variant="ghost" onClick={() => void run(() => removeConfirmed(b))}>{t('Remove')}</Button>}
          </SettingRow>
        )
      })}
      {msg && <div className="error-text" role="alert">{msg}</div>}
      <Environments setting="health.environments" />
      {pairing && <Dialog title={t('Pair a new server')} size="md" onClose={() => { setPairing(false); reload(); refresh() }}><PairWithHome /></Dialog>}
      {addPhone && <AddPhoneDialog onClose={() => setAddPhone(false)} />}
      {renaming && (
        <Dialog title={t('Rename server')} size="sm" onClose={() => setRenaming(null)} footer={<><Button variant="ghost" onClick={() => setRenaming(null)}>{t('Cancel')}</Button><Button variant="primary" disabled={!name.trim()} onClick={() => void saveName()}>{t('Save')}</Button></>}>
          <Field label={t('Name')}>{(id) => <input id={id} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void saveName() }} />}</Field>
        </Dialog>
      )}
    </>
  )
}
