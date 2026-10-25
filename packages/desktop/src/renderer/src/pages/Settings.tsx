import {
  AUTO_REVIEW_LIMITS, DANGER_IDS, DANGER_LABELS, DEFAULT_ASSISTANT, MODES, SURFACES, SURFACE_TITLES,
  type DangerId, type Mode, type PermissionLevel, type Settings as SettingsT, type Surface,
} from '@boathouse/protocol'
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { api, errText, req } from '../api'
import { useApp } from '../context'
import { emit } from '../lib/bus'
import { ACCENTS } from '../lib/appearance'
import { rowingOn, setRowing, subscribeRowing } from '../lib/rowing'
import { formatRelative, formatUsd } from '../lib/format'
import { validateNewRule } from '../lib/rules'
import { Banner, Combobox, EmptyState, Field, Switch, useNow } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { Splitter, usePane } from '../components/Splitter'
import { ADVANCED_PAGES, AUTONOMY, autonomyOf, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { PLAIN } from '../lib/plain'
import { shownError } from '../lib/visibility'
import { ModelSelect, useProviders } from '../components/ModelSelect'
import { Activity } from './Activity'
import { ErrorBanner, Sec, type Save } from './common'
import { BotBoxes, LimitsPage, ModelsPage, ServerSection } from './SettingsAdvanced'
import { ContextPage } from './SettingsContext'
import { PluginSettings } from '../components/PluginSurfaces'
import { QuickChecks } from './SettingsVoice'
import { Apps } from './Apps'
import { MemoryPage } from './SettingsMemory'
import { Usage } from './Usage'
import { PhoneAccess } from '../components/onboarding/PhoneAccess'
import { DevicesPage } from './SettingsDevices'
import { Routines } from './Routines'
import { ComputerSettings } from './SettingsComputer'
import { RecentErrors } from './RecentErrors'
import { SetupChecklist } from '../components/SetupChecklist'

const MODE_LABEL: Record<Mode, string> = {
  'auto-review': 'Auto-review',
  'always-allow': 'Always allow',
  'needs-approval': 'Needs approval',
  blocked: 'Blocked',
}
const LOCAL_LABEL: Record<PermissionLevel, string> = { ask: 'Ask every time', always: 'Always allow', never: 'Never' }

const PAGES: { id: SettingsPage; label: string; icon: IconName }[] = [
  { id: 'general', label: 'General', icon: 'settings' },
  { id: 'appearance', label: 'Appearance', icon: 'image' },
  { id: 'memory', label: 'Memory', icon: 'brain' },
  { id: 'computer', label: 'Computer', icon: 'terminal' },
  { id: 'apps', label: 'Apps', icon: 'apps' },
  { id: 'devices', label: 'Devices', icon: 'computer' },
  { id: 'usage', label: 'Usage', icon: 'usage' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
  { id: 'routines', label: 'Routines', icon: 'routines' },
  { id: 'models', label: 'Models', icon: 'sparkle' },
  { id: 'context', label: 'Context', icon: 'brain' },
  { id: 'approvals', label: 'Approvals & review', icon: 'check' },
  { id: 'limits', label: 'Limits', icon: 'ban' },
  { id: 'system', label: 'System', icon: 'globe' },
  { id: 'loop', label: 'Loop log', icon: 'activity' },
]

const NAV_MAX = () => 320

export function Settings() {
  const nav = usePane('boathouse.settingsNavWidth', 200, 150, NAV_MAX)
  const { settings, patchSettings, devMode, setDevMode, page, setPage, waitingCount } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const allowed = visibleSettingsPages(devMode)
  const pages = PAGES.filter((p) => allowed.includes(p.id))
  const cur = pages.some((p) => p.id === page) || page === 'routines' ? page : 'general'

  /** Optimistic save (context applies it immediately); on failure show the error and roll back. */
  const save: Save = async (patch) => {
    setErr(null)
    const prev = Object.fromEntries(Object.keys(patch).map((k) => [k, settings[k as keyof SettingsT]])) as Partial<SettingsT>
    try { await patchSettings(patch) } catch (e) {
      setErr(errText(e))
      void patchSettings(prev).catch(() => {})
    }
  }

  // ArrowUp/Down moves focus between pages; Enter / click selects.
  const arrows = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const t = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    t[t.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
    e.preventDefault()
  }
  const tab = (p: (typeof PAGES)[number]) => {
    return (
      <button key={p.id} role="tab" aria-label={p.label} aria-selected={p.id === cur} tabIndex={p.id === cur ? 0 : -1} onClick={() => setPage(p.id)}>
        <Icon name={p.icon} size={15} />
        <span className="grow">{p.label}</span>
        {p.id === 'activity' && waitingCount > 0 && <span className="rail-dot set-dot" role="img" aria-label={`${waitingCount} waiting for approval`} />}
      </button>
    )
  }
  const main = pages.filter((p) => !ADVANCED_PAGES.includes(p.id))
  const adv = pages.filter((p) => ADVANCED_PAGES.includes(p.id))

  return (
    <div className="settings">
      <div className="set-nav-wrap" style={{ width: nav.size }}>
      <Splitter pane={nav} edge="right" label="Resize settings sidebar" />
      <div className={devMode ? 'set-nav' : 'set-nav plain'} role="tablist" aria-orientation="vertical" aria-label="Settings pages" onKeyDown={arrows}>
        {main.map(tab)}
        {adv.length > 0 && <div className="set-group" role="presentation">Dev mode</div>}
        {adv.map(tab)}
      </div>
      </div>
      <div className="settings-body">
        <div className="settings-page">
          <select className="set-select" aria-label="Settings page" value={cur} onChange={(e) => setPage(e.target.value as SettingsPage)}>
            {main.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            {adv.length > 0 && <optgroup label="Dev mode">{adv.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>}
          </select>
          {err && <Banner kind="error" onDismiss={() => setErr(null)}>{shownError(err, devMode)}</Banner>}
          {cur === 'general' && !devMode && (
            <>
            <Sec title="General">
              <Notifications save={save} />
              <SaveLongReplies />
              <TimezoneSection save={save} />
              <PluginSettings place="notch" />
            </Sec>
            <Sec title={PLAIN.devSection}>
              <LocalSwitch label={PLAIN.devLabel} hint={PLAIN.devHint} checked={devMode} set={setDevMode} />
            </Sec>
            </>
          )}
          {cur === 'general' && devMode && (
            <>
            <Sec title="General">
              <DefaultModel save={save} />
              <Autonomy save={save} />
              <Notifications save={save} />
              <SaveLongReplies />
              <QuickChecks save={save} />
              <MorningNote />
              <TimezoneSection save={save} />
              <LocalSwitch label="Dev mode" hint="Show the rest of Settings, and full chat details" checked={devMode} set={setDevMode} />
              {devMode && (
                <>
                  <PluginSettings place="general" />
                  <PluginSettings place="notch" />
                  <div className="field">
                    <div className="row gap-3">
                      <div className="grow stack">
                        <span className="item-title">Allow incoming webhooks</span>
                        <span className="hint desc">Lets a routine's secret URL wake a Bot. Needs a server reachable from the internet.</span>
                      </div>
                      <Switch checked={settings.allowWebhooks === true} label="Allow incoming webhooks" onChange={(v) => void save({ allowWebhooks: v })} />
                    </div>
                  </div>
                  <Field label="Welcome tour"><div><button className="btn" onClick={() => emit('open-onboarding')}>Replay</button></div></Field>
                </>
              )}
            </Sec>
            </>
          )}
          {cur === 'appearance' && <Appearance save={save} />}
          {cur === 'memory' && <MemoryPage />}
          {cur === 'computer' && <ComputerSettings />}
          {cur === 'apps' && <Apps />}
          {cur === 'devices' && <>{devMode && <PhoneAccess kind="row" />}<DevicesPage /></>}
          
          {cur === 'usage' && <Usage />}
          {cur === 'activity' && <Activity />}
          {cur === 'routines' && <Routines />}
          {cur === 'loop' && <LoopLog />}
          {cur === 'models' && <ModelsPage save={save} />}
          {cur === 'context' && <ContextPage save={save} />}
          {cur === 'approvals' && <Sec title="Approvals & review"><ApprovalSection save={save} /><DangerList save={save} /><Corrections /><AutoReview save={save} /></Sec>}
          {cur === 'limits' && <LimitsPage save={save} />}
          {cur === 'system' && <Sec title="System"><SetupChecklist />{devMode && <ServerSection />}<KillSwitch /><LocalExecution />{devMode && <BotComputers />}</Sec>}
        </div>
      </div>
    </div>
  )
}

const THEMES: [SettingsT['theme'], string, 'cream'?][] = [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark'], ['cream', 'Cream', 'cream']]

function ThemeWin({ theme, tone, half }: { theme: 'dark' | 'light'; tone?: 'cream'; half?: boolean }) {
  return (
    <div className={half ? 'theme-win half' : 'theme-win'} data-theme={theme} data-tone={tone}>
      <div className="bar"><i /><i /><i /></div><div className="side" /><div className="b u" /><div className="b a" /><div className="b a2" />
    </div>
  )
}

function Appearance({ save }: { save: Save }) {
  const { settings, devMode } = useApp()
  const rowing = useSyncExternalStore(subscribeRowing, rowingOn, () => false)
  return (
    <Sec title="Appearance">
      <Field label="Theme">
        <div className="theme-row" role="radiogroup" aria-label="Theme">
          {THEMES.map(([id, label, tone]) => (
            <button key={id} type="button" role="radio" aria-checked={settings.theme === id} className="theme-opt" onClick={() => save({ theme: id })}>
              <span className="theme-thumb">
                {id === 'system'
                  ? <><ThemeWin theme="light" /><ThemeWin theme="dark" half /></>
                  : <ThemeWin theme={id === 'dark' ? 'dark' : 'light'} tone={tone} />}
              </span>
              {label}
            </button>
          ))}
        </div>
      </Field>
      <Field label="Accent">
        <div className="swatches" role="radiogroup" aria-label="Accent">
          {(['default', ...Object.keys(ACCENTS)] as SettingsT['accent'][]).map((a) => (
            <button key={a} type="button" role="radio" aria-checked={(settings.accent ?? 'default') === a} aria-label={a} title={a} className="swatch" style={{ '--sw': a === 'default' ? 'var(--accent)' : ACCENTS[a as keyof typeof ACCENTS].l[0] } as CSSProperties} onClick={() => save({ accent: a })} />
          ))}
        </div>
      </Field>
      <Field label="Font">
        {(id) => (
          <select id={id} value={settings.fontFamily ?? 'system'} onChange={(e) => save({ fontFamily: e.target.value as SettingsT['fontFamily'] })}>
            <option value="system">System</option>
            <option value="inter">Inter</option>
            <option value="serif">Serif</option>
            <option value="mono">Monospace</option>
          </select>
        )}
      </Field>
      <Field label="Text size">
        {(id) => (
          <select id={id} value={settings.density ?? 'default'} onChange={(e) => save({ density: e.target.value as SettingsT['density'] })}>
            <option value="compact">Compact</option>
            <option value="default">Default</option>
            <option value="comfortable">Comfortable</option>
          </select>
        )}
      </Field>
      {devMode && <Field label="Corner radius">
        {(id) => (
          <select id={id} value={settings.radius ?? 'default'} onChange={(e) => save({ radius: e.target.value as SettingsT['radius'] })}>
            <option value="default">Default</option>
            <option value="sharp">Sharp</option>
            <option value="round">Round</option>
          </select>
        )}
      </Field>}
      {devMode && <Field label="Chat width">
        {(id) => (
          <select id={id} value={settings.chatWidth ?? 'default'} onChange={(e) => save({ chatWidth: e.target.value as SettingsT['chatWidth'] })}>
            <option value="narrow">Narrow</option>
            <option value="default">Default</option>
            <option value="wide">Wide</option>
          </select>
        )}
      </Field>}
      {devMode && <Field label="Message bubbles">
        {(id) => (
          <select id={id} value={settings.messageBubbles ?? 'auto'} onChange={(e) => save({ messageBubbles: e.target.value as SettingsT['messageBubbles'] })}>
            <option value="auto">Auto (on unless Dev mode)</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>
        )}
      </Field>}
      <Field label="Dashboard style">
        {(id) => (
          <select id={id} value={settings.dashboardStyle ?? 'apple-hig'} onChange={(e) => save({ dashboardStyle: e.target.value as SettingsT['dashboardStyle'] })}>
            <option value="apple-hig">Apple HIG (default)</option>
            <option value="editorial">Editorial</option>
            <option value="terminal">Data-dense terminal</option>
            <option value="boathouse">Match Boathouse</option>
            <option value="custom">Custom</option>
          </select>
        )}
      </Field>
      {settings.dashboardStyle === 'custom' && <StylePrompt save={save} />}
      <LocalSwitch label="Rowing animation" hint="A small rower while a Bot is working." checked={rowing} set={async (v) => setRowing(v)} />
    </Sec>
  )
}

function StylePrompt({ save }: { save: Save }) {
  const { settings } = useApp()
  const [draft, setDraft] = useState(settings.dashboardStylePrompt ?? '')
  return (
    <Field label="Custom style prompt">
      {(id) => <><textarea id={id} rows={6} maxLength={8000} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== (settings.dashboardStylePrompt ?? '')) void save({ dashboardStylePrompt: draft }) }} /><span className="hint desc">Bots follow this when they build dashboards and pages. Blank uses Apple HIG.</span></>}
    </Field>
  )
}

function DefaultModel({ save }: { save: Save }) {
  const { settings } = useApp()
  const { list } = useProviders()
  return (
    <Field label="Model">
      {(id) => list ? <ModelSelect id={id} list={list} value={settings.model} label="Model" onChange={(v) => save({ model: v })} /> : <span className="hint">Loading models…</span>}
    </Field>
  )
}

function Autonomy({ save }: { save: Save }) {
  const { settings } = useApp()
  const cur = autonomyOf(settings.approvalModes)
  return (
    <Field label="Autonomy">
      {(id) => (
        <select id={id} aria-label="Autonomy" value={cur} onChange={(e) => {
          const mode = e.target.value as Mode
          if (!(AUTONOMY.some((m) => m.id === mode))) return
          void save({ approvalModes: Object.fromEntries(SURFACES.map((s) => [s, mode])) as SettingsT['approvalModes'] })
        }}>
          {cur === 'mixed' && <option value="mixed">Mixed</option>}
          {AUTONOMY.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      )}
    </Field>
  )
}

const QUARTER_HOURS = Array.from({ length: 96 }, (_, i) => `${String(i >> 2).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`)
const clock = (t: string) => new Date(2000, 0, 1, +t.slice(0, 2), +t.slice(3)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** Morning note time. Shown on General only while Dev mode is on. */
function MorningNote() {
  type Cfg = { agentId: string | null; morning: { enabled: boolean; time: string; weekdaysOnly: boolean; notify: boolean; sections: Record<string, boolean> }; meetings: { enabled: boolean; leadMinutes: number; notify: boolean; related: boolean } }
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { setErr(null); req<Cfg>('GET', '/api/briefings/config').then(setCfg).catch(setErr) }, [])
  useEffect(() => { load() }, [load])
  if (!cfg) return <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
  const saveTime = (time: string) => {
    const prev = cfg
    const next = { ...cfg, morning: { ...cfg.morning, enabled: true, time } }
    setCfg(next); setErr(null)
    req<Cfg>('PUT', '/api/briefings/config', next).then(setCfg).catch((e) => { setCfg(prev); setErr(e) })
  }
  const times = QUARTER_HOURS.includes(cfg.morning.time) ? QUARTER_HOURS : [cfg.morning.time, ...QUARTER_HOURS]
  return (
    <div className="field">
      <ErrorBanner error={err} onRetry={() => saveTime(cfg.morning.time)} onDismiss={() => setErr(null)} />
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">{PLAIN.morningLabel}</span>
          <span className="hint desc">{PLAIN.morningHint}</span>
        </div>
        <select aria-label={PLAIN.morningLabel} value={cfg.morning.time} onChange={(e) => saveTime(e.target.value)}>
          {times.map((t) => <option key={t} value={t}>{clock(t)}</option>)}
        </select>
      </div>
    </div>
  )
}

/** Long replies kept as files. The switch lives in General, in plain words. */
function SaveLongReplies() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => { api.libraryAutoSave().then((s) => setOn(s.autoSave)).catch(() => setOn(null)) }, [])
  if (on === null) return null
  const set = (v: boolean) => { setOn(v); api.setLibraryAutoSave(v).catch(() => setOn(!v)) }
  return (
    <div className="field">
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Save long replies as files</span>
          <span className="hint desc">Keeps a long reply, or a whole code file, in Files.</span>
        </div>
        <Switch checked={on} label="Save long replies as files" onChange={set} />
      </div>
    </div>
  )
}

function Notifications({ save }: { save: Save }) {
  const { settings, devMode } = useApp()
  return (
    <div className="field">
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Notifications</span>
          <span className="hint desc">{devMode ? 'Push budget and approval alerts to your phone. Set the phone up under Apps.' : PLAIN.notifyHint}</span>
        </div>
        <Switch checked={settings.budget.ntfy} label="Notifications" onChange={(v) => void save({ budget: { ...settings.budget, ntfy: v } })} />
      </div>
    </div>
  )
}

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const ZONES: string[] = [...new Set([...((Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []), 'UTC', LOCAL_ZONE])].sort()

const SYSTEM = `System (${LOCAL_ZONE})`

function TimezoneSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <Field label="Timezone">
      {(id) => (
        <>
          <Combobox id={id} value={settings.timezone || SYSTEM} options={[SYSTEM, ...ZONES]} onChange={(v) => save({ timezone: v === SYSTEM ? '' : v })} />
          {settings.timezone !== '' && <div><button className="btn sm" onClick={() => save({ timezone: '' })}>Use this computer's zone ({LOCAL_ZONE})</button></div>}
        </>
      )}
    </Field>
  )
}

/** Desktop-local on/off preference; shows the error if the main process rejects it. */
function LocalSwitch({ label, hint, checked, set }: { label: string; hint?: string; checked: boolean; set(v: boolean): Promise<void> }) {
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="field">
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">{label}</span>
          {hint && <span className="hint desc">{hint}</span>}
        </div>
        <Switch checked={checked} label={label} onChange={(v) => { setErr(null); set(v).catch((e) => setErr(errText(e))) }} />
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}

function LoopLog() {
  const [lines, setLines] = useState<string[] | null>(null)
  const [errors, setErrors] = useState<{ ts: string; scope: string; msg: string; botId?: string }[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => {
    setErr(null)
    api.loopLog().then(setLines).catch((e) => { setErr(e); setLines([]) })
    api.recentErrors().then(setErrors).catch((e) => { setErr(e); setErrors([]) })
  }, [])
  useEffect(() => { load() }, [load])
  return (
    <>
      <Sec title="Loop log">
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        <div><button className="btn sm" onClick={load}>Refresh</button></div>
        <pre className="pane-instructions">{lines?.length ? lines.join('\n') : lines ? 'Empty' : ''}</pre>
      </Sec>
      <Sec title="Recent errors">
        {errors ? <RecentErrors rows={errors} /> : null}
      </Sec>
    </>
  )
}

function BotComputers() {
  const n = useApp().agents.filter((a) => a.kind === 'bot').length
  return <details><summary className="item-title">Bot computers ({n})</summary><BotBoxes /></details>
}

function KillSwitch() {
  const { halted, stopAll, resume } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const kill = async (fn: () => Promise<void>) => {
    setErr(null); setBusy(true)
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="field">
      <div className="row gap-3">
        <span className={`dot ${halted ? 'bad' : 'ok'}`} aria-hidden="true" />
        <span className="grow item-title">{halted ? 'Stopped' : 'Running'}</span>
        {halted
          ? <button className="btn primary" disabled={busy} aria-busy={busy} onClick={() => kill(resume)}>Resume</button>
          : <button className="btn danger" disabled={busy} aria-busy={busy} onClick={() => kill(stopAll)}>Stop all</button>}
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}

function LocalExecution() {
  const [local, setLocal] = useState<PermissionLevel | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [pendingAlways, setPendingAlways] = useState(false)
  const [confirmed, setConfirmed] = useState(false)

  useEffect(() => { window.desktop.getLocalToolPermission().then(setLocal).catch((e) => setErr(errText(e))) }, [])

  const applyLocal = (p: PermissionLevel) => {
    setErr(null)
    window.desktop.setLocalToolPermission(p).then(() => { setLocal(p); setPendingAlways(false); setConfirmed(false) }).catch((x) => setErr(errText(x)))
  }
  return (
    <>
      <Field label="Local execution" error={err}>
        {(id) => (
          <select
            id={id}
            value={pendingAlways ? 'always' : local ?? 'ask'}
            disabled={local === null}
            onChange={(e) => {
              const p = e.target.value as PermissionLevel
              if (p === 'always' && local !== 'always') { setPendingAlways(true); setConfirmed(false) } else { setPendingAlways(false); applyLocal(p) }
            }}
          >
            {(Object.keys(LOCAL_LABEL) as PermissionLevel[]).map((p) => <option key={p} value={p}>{LOCAL_LABEL[p]}</option>)}
          </select>
        )}
      </Field>
      {(pendingAlways || local === 'always') && (
        <div className="danger-panel" role="alert">
          <strong>Bots can run commands on this Mac without asking.</strong>
          {pendingAlways && (
            <>
              <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> I understand</label>
              <div className="row gap">
                <button className="btn danger primary sm" disabled={!confirmed} onClick={() => applyLocal('always')}>Always allow</button>
                <button className="btn sm" onClick={() => { setPendingAlways(false); setConfirmed(false) }}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  )
}

function ApprovalSection({ save }: { save: Save }) {
  const { settings, navigate } = useApp()
  return (
    <>
      <p className="hint desc">How each kind of action is handled. Per-tool Allow / Ask / Block is set in <button className="btn sm ghost" onClick={() => navigate('settings:apps')}>Settings &gt; Apps</button>.</p>
      {SURFACES.map((s: Surface) => (
        <Field key={s} label={SURFACE_TITLES[s]}>
          {(id) => (
            <select id={id} value={settings.approvalModes[s]} onChange={(e) => save({ approvalModes: { ...settings.approvalModes, [s]: e.target.value as Mode } })}>
              {!MODES.includes(settings.approvalModes[s]) && <option value={settings.approvalModes[s]}>Unknown ({settings.approvalModes[s]})</option>}
              {MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
            </select>
          )}
        </Field>
      ))}
    </>
  )
}

function DangerList({ save }: { save: Save }) {
  const { settings } = useApp()
  const a = settings.assistant ?? DEFAULT_ASSISTANT
  const toggle = (id: DangerId) => {
    const danger = a.danger.includes(id) ? a.danger.filter((d) => d !== id) : [...a.danger, id]
    void save({ assistant: { ...a, danger } })
  }
  return (
    <>
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Let the Bot decide</span>
          <span className="hint desc">Auto-approve tool calls except the list below. Email and messages to other people still need your approval.</span>
        </div>
        <Switch checked={a.decide} label="Let the Bot decide" onChange={(v) => save({ assistant: { ...a, decide: v } })} />
      </div>
      {DANGER_IDS.map((id) => (
        <label key={id} className="check"><input type="checkbox" checked={a.danger.includes(id)} onChange={() => toggle(id)} /> {DANGER_LABELS[id]}</label>
      ))}
    </>
  )
}

function Corrections() {
  const { agents } = useApp()
  const main = agents.find((a) => a.isMain)
  const [rows, setRows] = useState<{ id: string; text: string; draft: string }[]>([])
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    if (!main) return
    api.memories(main.id).then((ms) => setRows(ms.filter((m) => m.scope === 'bot' && m.text.startsWith('Correction: ')).map((m) => ({ id: m.id, text: m.text, draft: m.text.slice('Correction: '.length) })))).catch((e) => setErr(errText(e)))
  }, [main])
  useEffect(() => { load() }, [load])
  if (!main) return null
  const saveRow = async (row: { id: string; draft: string }) => {
    const text = `Correction: ${row.draft.trim()}`.slice(0, 280)
    try {
      await api.deleteMemory(row.id)
      await api.remember(main.id, text)
      load()
    } catch (e) { setErr(errText(e)) }
  }
  return (
    <div className="stack gap">
      <span className="item-title">Corrections</span>
      <span className="hint desc">Corrections this Bot picked up from chat. It applies them next time.</span>
      {err && <Banner kind="error">{err}</Banner>}
      {rows.length === 0 && <span className="hint">None yet.</span>}
      {rows.map((row) => (
        <div key={row.id} className="row gap">
          <input className="grow" aria-label="Correction" value={row.draft} onChange={(e) => setRows((rs) => rs.map((r) => r.id === row.id ? { ...r, draft: e.target.value } : r))} />
          <button type="button" className="btn sm" onClick={() => void saveRow(row)}>Save</button>
          <button type="button" className="btn sm ghost" onClick={() => void api.deleteMemory(row.id).then(load).catch((e) => setErr(errText(e)))}>Delete</button>
        </div>
      ))}
    </div>
  )
}

function AutoReview({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <div className="row gap-3">
        <span className="grow">Review actions automatically</span>
        <Switch
          checked={settings.autoReview.isEnabled} label="Review actions automatically"
          onChange={(v) => save({ autoReview: { ...settings.autoReview, isEnabled: v } })}
        />
      </div>
      <RuleList
        title="Allow rules"
        rules={settings.autoReview.allowInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, allowInstructions: r } })}
      />
      <RuleList
        title="Block rules"
        rules={settings.autoReview.blockInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, blockInstructions: r } })}
      />
    </>
  )
}

function RuleList({ title, rules, onChange }: { title: string; rules: string[]; onChange(r: string[]): void }) {
  const [draft, setDraft] = useState('')
  const problem = draft.trim() ? validateNewRule(rules, draft) : null
  const add = () => {
    if (validateNewRule(rules, draft)) return
    onChange([...rules, draft.trim()])
    setDraft('')
  }
  return (
    <div className="stack gap">
      <div className="row gap"><span className="grow item-title">{title}</span><span className="hint tnum">{rules.length}/{AUTO_REVIEW_LIMITS.maxRules}</span></div>
      {rules.length > 0 && (
        <ul className="plain">
          {rules.map((r, i) => (
            <li key={i} className="row gap">
              <span className="grow pre-wrap">{r}</span>
              <button className="btn sm ghost" aria-label={`Remove rule: ${r.slice(0, 40)}`} onClick={() => onChange(rules.filter((_, j) => j !== i))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        aria-label={`New ${title.toLowerCase()} rule`}
        rows={2}
        maxLength={AUTO_REVIEW_LIMITS.maxChars + 200}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Add a rule…"
      />
      <div className="row gap">
        <button className="btn sm" disabled={!draft.trim() || problem !== null} onClick={add}>Add rule</button>
        <span className="hint tnum">{draft.length}/{AUTO_REVIEW_LIMITS.maxChars}</span>
        {problem && <span className="error-text" role="alert">{problem}</span>}
      </div>
    </div>
  )
}
