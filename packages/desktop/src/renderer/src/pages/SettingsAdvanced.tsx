import { PERSISTENCE, REVIEWER_MODEL, type Agent, type ConciergeMode, type Effort, type Persistence } from '@tabs/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, getConnection } from '../api'
import { ModelDetails } from '../components/ModelDetails'
import { LocalFallbackHint } from '../components/LocalFallbacks'
import { ModelPicker } from '../components/ModelPicker'
import { ChatGptPaste } from '../components/ChatGptPaste'
import { ExtLink } from '../components/ExtLink'
import { groupModels, modelName, modelOptions, ModelSelect, providersChanged, useProviders } from '../components/ModelSelect'
import { PluginSettings } from '../components/PluginSurfaces'
import { useApp } from '../context'
import { Banner, Dialog, Field, Segmented, Select, Skeleton, Switch, Button } from '../ui'
import type { BackendView } from '@tabs/protocol'
import { removeConfirmed, statusLabel, statusOf, switchTo, useBackends } from '../lib/backends'
import { PairWithHome, pairAndTell, pairBackAndTell } from '../plugins/devices/SettingsDevices'
import { TailnetComputers } from '../plugins/devices/TailnetComputers'
import { ServeComputers } from '../plugins/devices/ServeComputers'
import { SettingRow } from './settingRow'
import { chatgptState } from '../lib/providerStates'
import { shownError } from '../lib/visibility'
import { getWorkspace } from '../lib/workspace'
import { backgroundGroups } from '../lib/backgroundModel'
import { Apps } from './Apps'
import { PageSections } from './blocks'
import { Sec, type PageProps, type Save } from './common'
import { ContextPage } from './SettingsContext'
import { CapabilityEngines, EnginesPage } from './SettingsEngines'
import { SetupChecklist } from '../components/SetupChecklist'
import { SystemPromptView } from '../components/SystemPromptView'
import { t } from '../../../shared/i18n'
import { applyPreset, HOSTED_PRESETS, parseModelIds, presetFor } from '../lib/hostedPresets'

const EFFORTS: Effort[] = ['low', 'medium', 'high']
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)

/** Settings > Models: the plans Bots use, the models they start from, and models on this computer. */
export function ModelsPage(props: PageProps) {
  return <PageSections page="models" {...props} own={[{ order: 10, node: <ProvidersSec /> }, { order: 20, node: <ModelDefaults save={props.save} /> }, { order: 30, node: <LocalModels /> }]} />
}

/** Settings > Serving: which computers run and reach Tabs. Plugins that keep links to other servers add them under More (place "serving-more"). */
export function BackendsPage(props: PageProps) {
  return <PageSections page="backends" {...props} own={[{ order: 10, node: <BackendsSection setting="health.server" /> }, { order: 50, more: true, node: <PluginSettings place="serving-more" /> }]} />
}

/** Settings > Advanced: which service does a job, and what they need set up. */
export function AdvancedPage(props: PageProps) {
  return <PageSections page="advanced" {...props} own={[{ order: 10, node: <CapabilityEngines /> }, { order: 20, node: <Sec title={t('Setup')}><SetupChecklist setting="health.checklist" /></Sec> }]} />
}

/** Dev mode > Agent tuning. */
export function TuningPage(props: PageProps) {
  return <PageSections page="advanced/tuning" {...props} own={[{ order: 10, node: <ContextPage save={props.save} /> }, { order: 20, node: <SystemPromptView /> }, { order: 30, node: <LimitsPage save={props.save} /> }]} />
}

/** Dev mode > Engines & plugins. An opened plugin takes the whole page. */
export function EnginesDevPage(props: PageProps) {
  const [open, setOpen] = useState(false)
  return <>{!open && <EnginesPage />}<Apps view="engines" onDetail={setOpen} />{!open && <PageSections page="advanced/engines" {...props} own={[{ order: 10, node: <ModelEngines save={props.save} /> }]} />}</>
}

/** The models every Bot starts from, and how hard they think. Every model choice comes from the server's provider list. */
export function ModelDefaults({ save }: { save: Save }) {
  const { settings, agents, devMode } = useApp()
  const { list } = useProviders()
  const own = agents.filter((a) => a.model && !a.archived).length
  const usable = list ? modelOptions(list) : []
  const cur = settings.model.includes(':') ? settings.model : `anthropic:${settings.model}`
  return (
    <Sec title={t('Defaults')}>
      {list && usable.length > 0 && !usable.some((o) => o.id === cur) && <Banner kind="warn">{t('Your main model is not connected. Pick another, or connect its provider above.')}</Banner>}
      <SettingRow setting="models.default" label={t('Main model')} desc={t('For every Bot without its own model.')}>
        {(id) => (list ? <ModelSelect id={id} list={list} value={settings.model} label={t('Main model')} onChange={(v) => save({ model: v })} saysOff /> : <Skeleton lines={1} />)}
      </SettingRow>
      <PluginSettings place="models-default" />
      {own > 0 && <p className="hint">{own === 1 ? t('1 Bot uses its own model.') : `${own} Bots use their own model.`}</p>}
      <SettingRow setting="models.reviewer" label={t('Background model')} desc={t('Titles, safety checks and the status line. Automatic matches your provider.')}>
        {(id) => (list ? <ModelPicker id={id} label={t('Background model')} value={settings.reviewerModel} options={[{ id: REVIEWER_MODEL, label: t('Automatic') }]} groups={backgroundGroups(groupModels(list, devMode).map((g) => ({ ...g, options: g.options.filter((o) => o.id !== REVIEWER_MODEL) })))} nameOf={modelName(list)} onChange={(v) => save({ reviewerModel: v })} /> : <Skeleton lines={1} />)}
      </SettingRow>
      <LocalFallbackHint feature="background" />
      <SettingRow setting="models.effort" label={t('Thinking effort')} desc={t('Higher thinks longer and costs more.')}>
        {(id) => (
          <select id={id} value={settings.effort} onChange={(e) => save({ effort: e.target.value as Effort })}>
            {EFFORTS.map((x) => <option key={x} value={x}>{cap(x)}</option>)}
          </select>
        )}
      </SettingRow>
    </Sec>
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
  return <Sec title={t('Local models')}><LocalBackends reload={reload} /></Sec>
}

/** Connect: the Claude plan, then the ChatGPT plan. */
export function ProvidersSec() {
  const { list } = useProviders()
  const empty = !!list && modelOptions(list).length === 0
  return (
    <Sec title={t('Connect')} setting="models.providers">
      {empty && <Banner kind="warn">{t('Nothing is connected yet, so your Bots can\'t reply. Sign in to Claude or ChatGPT below.')}</Banner>}
      <p className="hint">{t('Connect at least one plan. Your Bots can use any of its models.')}</p>
      <div className="stack provider-routes">
        <PluginSettings place="models" />
        <ChatGptPlan />
      </div>
    </Sec>
  )
}

const USAGE_URL = 'https://chatgpt.com/settings/usage'

/** ChatGPT subscription. The token is not an API key, and there is no API key to fall back to. */
function ChatGptPlan() {
  const { devMode } = useApp()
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
        {st.secondary && <Button disabled={!!busy} loading={busy === 'out'} onClick={() => void run('out', () => api.disconnectApp('chatgpt'))} size="sm">{st.secondary}</Button>}
      </div>
      {pasteUrl && st.kind !== 'connected' && <ChatGptPaste url={pasteUrl} onDone={() => { setPasteUrl(null); void load().then(providersChanged) }} onCancel={() => { setPasteUrl(null); void load() }} />}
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
    <Field setting="models.local-backend" label={t('Model server on {name}', { name: instance?.name ?? 'the server' })}>
      {(id) => (
        <>
          <select id={id} aria-label={t('Model server on {name}', { name: instance?.name ?? 'the server' })} value={rows ? active : ''} disabled={!rows} onChange={(e) => pick(e.target.value)}>
            {!rows && <option value="">{t('Checking…')}</option>}
            {rows?.map((r) => <option key={r.id} value={r.id}>{r.label} — {status(r)}</option>)}
          </select>
          {active === 'openai-compat' && (
            <>
              <Select label={t('Preset')} value={presetFor(url)} options={HOSTED_PRESETS.map((p) => ({ value: p.id, label: t(p.label) }))} onChange={(v) => setUrl(applyPreset(v, url))} />
              <input aria-label={t('Server address')} placeholder={t('http://127.0.0.1:8000/v1')} value={url} onChange={(e) => setUrl(e.target.value)} />
              <input aria-label={t('API key')} type="password" autoComplete="off" placeholder={last4 ? `${t('Key saved, ends in')} ${last4}` : t('API key (optional)')} value={key} onChange={(e) => setKey(e.target.value)} />
              <input aria-label={t('Model ids')} placeholder={t('Model ids, separated by commas')} value={ids} onChange={(e) => setIds(e.target.value)} />
              <span className="hint">{t('A blank key keeps the saved key. Ids you type are added to the ones the server lists.')}</span>
              <div className="row" style={{ justifyContent: 'flex-end' }}><Button onClick={saveUrl} size="sm">{t('Save')}</Button></div>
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
  { id: 'auto', get label() { return t('Auto') }, get hint() { return t('The main Bot hands requests to the best Bot or crew and shows who it asked.') } },
]

/** Advanced › Agent loop: persistence and crew routing. Round and crew brakes are fixed in code. */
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
      <Field setting="limits.concierge" label={t('Pass requests to other Bots')}>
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
    <SettingRow setting="health.remote-only" label={t('Use only the paired server')} desc={t('Never start a server on this computer. Applies at next start.')}>
      {() => <Switch label={t('Use only the paired server')} checked={on} onChange={(v) => { setOn(v); void window.desktop.setRemoteOnly!(v) }} />}
    </SettingRow>
  )
}

/** Serving: every server this computer is paired to. Switching relaunches onto the chosen one; tokens stay in main and never reach this page. */
export function BackendsSection({ setting }: { setting?: string }) {
  const { list, status, refresh, reload } = useBackends()
  const [msg, setMsg] = useState<string | null>(null)
  const [pairing, setForm] = useState<{ at: string; n: number } | null>(null) // the pair dialog: the address it starts from, '' for none. `n`: each opening is a new form, also when a link arrives while one is up
  const setPairing = (at: string | null) => setForm((f) => (at === null ? null : { at, n: (f?.n ?? 0) + 1 }))
  useEffect(() => { // a pair link opened from outside: the form starts from its address
    const take = () => { void window.desktop.takePairAddress?.().then((u) => { if (u) setPairing(u) }).catch(() => {}) }
    take()
    return window.desktop.onNavigate?.((v) => { if (v === 'settings:backends') take() }) // this page may be open already
  }, [])
  const [paired, setPaired] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [again, setAgain] = useState(0)
  const lookAgain = () => setAgain((n) => n + 1), recheck = () => { reload(); refresh(); lookAgain() }
  const pairNow = async (url: string, name: string) => { setBusy(true); setPaired(null); setPaired(await pairAndTell(url, null, name)); setBusy(false); recheck() }
  const backNow = async (id: string, name: string) => { setBusy(true); setPaired(null); setPaired(await pairBackAndTell(id, name)); setBusy(false); recheck() }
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
      {w?.fallback && <Banner kind="warn">{t('Working in the local workspace because your home server did not answer. Nothing here is saved to it.')}</Banner>}
      {window.desktop.localServing && (
        <Sec title={t('This computer’s server')}>
          <ServeComputers again={again} onChanged={lookAgain} />
        </Sec>
      )}
      <Sec title={t('Servers')} actions={<Button size="sm" variant="ghost" onClick={recheck}>{t('Re-check')}</Button>}>
        <p className="hint">{t('The Tabs server that holds your chats and runs your Bots. Switching restarts the app.')}</p>
        {list.map((b) => {
          const st = statusOf(status, b.id)
          return (
            <SettingRow key={b.id} setting={b.id === list[0]?.id ? setting : undefined} label={b.name} desc={b.kind === 'local' ? t('Local · this computer’s own server') : `Remote · ${b.url}`}>
              {b.active && <span className="badge ok">{t('Active')}</span>}
              {b.active && !b.running && <span className="badge warn">{t('Not reachable')}</span>}
              <span className={`badge ${st === 'online' ? 'ok' : st === 'offline' ? 'bad' : ''}`} aria-label={`${b.name}: ${statusLabel(st)}`}>{statusLabel(st)}</span>
              {!(b.active && b.running) && (() => { const down = st === 'offline' && b.kind !== 'local'; return <Button size="sm" disabled={down} tip={down ? t('Not answering. Re-check when it is back.') : undefined} onClick={() => void run(() => switchTo(b, st))}>{t('Switch')}</Button> })() /* the local server starts on its own when switched to */}
              <Button size="sm" variant="ghost" onClick={() => { setName(b.name); setRenaming(b) }}>{t('Rename')}</Button>
              {b.removable && <Button size="sm" variant="ghost" onClick={() => void run(() => removeConfirmed(b)).then(lookAgain)}>{t('Remove')}</Button>}
            </SettingRow>
          )
        })}
        {window.desktop.setRemoteOnly && list.some((b) => b.kind === 'remote' && b.active) && <RemoteOnlyRow />}
        {msg && <div className="error-text" role="alert">{msg}</div>}
      </Sec>
      <Sec title={t('Your other computers')}>
        {window.desktop.tailnetComputers && <TailnetComputers busy={busy} again={again} onPair={(url, name) => void pairNow(url, name)} onCode={setPairing} onPaired={() => { reload(); refresh() }} {...(window.desktop.pairBack ? { onBack: (id: string, name: string) => void backNow(id, name) } : {})} />}
        {paired && (paired.kind === 'ok' ? <span className="hint" role="status">{paired.text}</span> : <div className="error-text" role="alert">{paired.text}</div>)}
        <SettingRow setting="devices.pair-home" label={t('Use an address, code or link')} desc={t('For a computer that is not listed here.')}>
          <Button size="sm" icon="plus" onClick={() => setPairing('')}>{t('Pair another computer')}</Button>
        </SettingRow>
      </Sec>
      {pairing !== null && <Dialog title={t('Pair another computer')} size="md" onClose={() => { setPairing(null); recheck() }}><PairWithHome key={pairing.n} at={pairing.at} /></Dialog>}
      {renaming && (
        <Dialog title={t('Rename server')} size="sm" onClose={() => setRenaming(null)} footer={<><Button variant="ghost" onClick={() => setRenaming(null)}>{t('Cancel')}</Button><Button variant="primary" disabled={!name.trim()} onClick={() => void saveName()}>{t('Save')}</Button></>}>
          <Field label={t('Name')}>{(id) => <input id={id} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void saveName() }} />}</Field>
        </Dialog>
      )}
    </>
  )
}
