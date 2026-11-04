import {
  AUTONOMY_LEVELS, AUTO_REVIEW_LIMITS, CONTEXT_PRESETS, DANGER_IDS, DANGER_LABELS, DEFAULT_ASSISTANT, MODES, SURFACES, SURFACE_TITLES,
  ACCENTS, THEMES, autonomyPatch, themeById, type Autonomy, type ContextPresetId, type DangerId, type Mode, type PendingApproval, type PermissionLevel, type Settings as SettingsT, type Surface,
} from '@boathouse/protocol'
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type FC, type KeyboardEvent, type ReactNode } from 'react'
import { api, errText, req } from '../api'
import { notifyError, useApp } from '../context'
import { MORNING_OFF, morningValue, withMorningChoice } from '../lib/briefing'
import { emit } from '../lib/bus'
import { themeAttrs, themeVars } from '../lib/appearance'
import { formatRelative, formatUsd } from '../lib/format'
import { validateNewRule } from '../lib/rules'
import { askConfirm, Banner, Combobox, EmptyState, Switch, useNow } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { Splitter, usePane } from '../components/Splitter'
import { ADVANCED_PAGES, SETTINGS_PAGES, currentSettingsPage, displayedAutonomy, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { openAppNext, openAutomatedNext } from '../lib/tour'
import { PRESET_LABELS, presetOf } from '../lib/context'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { PLAIN } from '../lib/plain'
import { shownError } from '../lib/visibility'
import { ModelSelect, useProviders } from '../components/ModelSelect'
import { Activity } from './Activity'
import { ErrorBanner, Sec, type Save } from './common'
import { resolvedGlobal, toPatch } from './SettingsContext'
import { SettingRow } from './settingRow'
import { SchemaSettings } from '../plugins/SchemaSettings'
import { LimitsPage, ModelsPage, ServerSection } from './SettingsAdvanced'
import { ContextPage } from './SettingsContext'
import { PluginSettings } from '../components/PluginSurfaces'
import { QuickChecks } from './SettingsVoice'
import { Apps } from './Apps'
import { Usage } from './Usage'
import { pending, setAutoResume, useRecovery, type AutoResume } from '../lib/recovery'
import { RecentErrors } from './RecentErrors'
import { HealthPage } from './Health'
import { SetupChecklist } from '../components/SetupChecklist'

const MODE_LABEL: Record<Mode, string> = {
  'auto-review': 'Auto-review',
  'always-allow': 'Always allow',
  'needs-approval': 'Needs approval',
  blocked: 'Blocked',
}
const LOCAL_LABEL: Record<PermissionLevel, string> = { ask: 'Ask every time', always: 'Always allow', never: 'Never' }

type PluginPage = { label: string; icon: IconName; Page: FC<{ save: Save; devMode: boolean }> }
// plugins/<id>/settings.tsx exports `settingsPages` keyed by Settings page id; no edit here to add a plugin's.
const PLUGIN_PAGES: Record<string, PluginPage> = Object.assign({}, ...Object.values(import.meta.glob<{ settingsPages: Record<string, PluginPage> }>('../plugins/*/settings.tsx', { eager: true })).map((m) => m.settingsPages))

const CORE_PAGES: Partial<Record<SettingsPage, { label: string; icon: IconName }>> = {
  general: { label: 'General', icon: 'settings' },
  autonomy: { label: 'Autonomy', icon: 'check' },
  appearance: { label: 'Appearance', icon: 'image' },
  apps: { label: 'Apps', icon: 'apps' },
  usage: { label: 'Usage', icon: 'usage' },
  activity: { label: 'Activity', icon: 'activity' },
  models: { label: 'Models', icon: 'sparkle' },
  context: { label: 'Context', icon: 'brain' },
  limits: { label: 'Limits', icon: 'ban' },
  system: { label: 'System', icon: 'globe' },
  loop: { label: 'Loop log', icon: 'activity' },
  health: { label: 'Health', icon: 'activity' },
}

// nav.ts SETTINGS_PAGES owns tab order; a page with neither a core nor a plugin entry gets no tab.
const PAGES: { id: SettingsPage; label: string; icon: IconName }[] = SETTINGS_PAGES.flatMap((id) => {
  const e = CORE_PAGES[id] ?? PLUGIN_PAGES[id]
  return e ? [{ id, label: e.label, icon: e.icon }] : []
})

const NAV_MAX = () => 320

function Placed({ title, place }: { title: string; place: string }) {
  const n = useDesktopPlugins().settings.filter((s) => s.place === place).length
  if (n === 0) return null
  return <Sec title={title}><PluginSettings place={place} /></Sec>
}

export function Settings() {
  const nav = usePane('boathouse.settingsNavWidth', 200, 150, NAV_MAX)
  const { settings, patchSettings, reloadSettings, devMode, setDevMode, page, setPage, waitingCount } = useApp()
  const interrupted = pending(useRecovery().items).length
  const [err, setErr] = useState<string | null>(null)
  const allowed = visibleSettingsPages(devMode)
  const pages = PAGES.filter((p) => allowed.includes(p.id))
  const cur = currentSettingsPage(page, pages.map((p) => p.id))
  const Active = PLUGIN_PAGES[cur]?.Page

  /** Optimistic save (context applies it immediately); on failure show the error and roll back. */
  const save: Save = async (patch) => {
    setErr(null)
    const prev = Object.fromEntries(Object.keys(patch).map((k) => [k, settings[k as keyof SettingsT]])) as Partial<SettingsT>
    try { await patchSettings(patch) } catch (e) {
      setErr(errText(e))
      void patchSettings(prev).catch(() => {
        setErr(`${errText(e)}. The change couldn't be undone; showing the saved settings.`)
        // re-read what the server has (no write)
        void reloadSettings().catch(() => {})
      })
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
        {p.id === 'routines' && interrupted > 0 && <span className="badge warn" role="img" aria-label={`${interrupted} interrupted`}>{interrupted}</span>}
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
          {cur === 'general' && (
            <>
            <Sec title="General">
              <Notifications save={save} />
              <SaveLongReplies />
              <QuickChecks save={save} part="switch" />
              <MorningNote />
              <ProactiveCheckins devMode={devMode} saveSettings={save} />
              <TimezoneSection save={save} />
              <Webhooks save={save} />
              <LocalSwitch label={PLAIN.devLabel} hint={PLAIN.devHint} checked={devMode} set={setDevMode} />
              <SettingRow label="Setup" desc="Walk through sign-in, apps, permissions and your first Bot again.">
                <button className="btn" onClick={() => void api.resetOnboarding().then(() => emit('open-onboarding')).catch(notifyError)}>Set up again</button>
              </SettingRow>
            </Sec>
            <Placed title="Voice" place="voice" />
            <Placed title="Coding" place="coding" />
            <Placed title="Notch" place="notch" />
            <Placed title="Logins" place="logins" />
            {devMode && (
              <Sec title="Advanced">
                <PluginSettings place="voice-advanced" />
                <PromptSize save={save} />
                <QuickChecks save={save} part="model" />
              </Sec>
            )}
            </>
          )}
          {cur === 'appearance' && <><Appearance save={save} /><Placed title="Avatar" place="appearance" /></>}
          {cur === 'apps' && <Apps />}
          {Active && <Active save={save} devMode={devMode} />}
          
          {cur === 'usage' && <Usage />}
          {cur === 'activity' && <Activity />}
          {cur === 'loop' && <LoopLog />}
          {cur === 'health' && <HealthPage save={save} />}
          {cur === 'models' && <ModelsPage save={save} />}
          {cur === 'context' && <ContextPage save={save} />}
          {cur === 'autonomy' && <AutonomyPage save={save} devMode={devMode} />}
          {cur === 'limits' && <LimitsPage save={save} />}
          {cur === 'system' && <Sec title="System"><SetupChecklist />{devMode && <ServerSection />}<KillSwitch /><LocalExecution /></Sec>}
        </div>
      </div>
    </div>
  )
}

/** A mini window drawn from the theme's own tokens (not data-theme), so it shows the accent that would apply. */
function ThemeWin({ theme, accent, half }: { theme: string; accent: SettingsT['accent']; half?: boolean }) {
  return (
    <div className={half ? 'theme-win half' : 'theme-win'} style={themeVars(themeById(theme), accent) as CSSProperties}>
      <div className="bar"><i /><i /><i /></div><div className="side" /><div className="b u" /><div className="b a" /><div className="b a2" />
    </div>
  )
}

function Appearance({ save }: { save: Save }) {
  const { settings, devMode } = useApp()
  // Painted from the theme data, never var(--accent): that mirrors whatever is picked and made the default swatch unidentifiable.
  const def = themeById(themeAttrs(settings.theme, window.matchMedia('(prefers-color-scheme: dark)').matches).id)
  const swatch = (a: SettingsT['accent']): string => a === 'default' ? def.t.accent : ACCENTS[a as keyof typeof ACCENTS][def.base === 'dark' ? 'd' : 'l'][0]
  return (
    <Sec title="Appearance">
      <SettingRow label="Theme" block>
        <div className="theme-row" role="radiogroup" aria-label="Theme">
          {([['system', 'Auto'], ...THEMES.map((t) => [t.id, t.label])] as [string, string][]).map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={settings.theme === id} className="theme-opt" onClick={() => save({ theme: id as SettingsT['theme'] })}>
              <span className="theme-thumb">
                {id === 'system'
                  ? <><ThemeWin theme="light" accent={settings.accent} /><ThemeWin theme="dark" accent={settings.accent} half /></>
                  : <ThemeWin theme={id} accent={settings.accent} />}
              </span>
              {label}
            </button>
          ))}
        </div>
      </SettingRow>
      <SettingRow label="Accent" block>
        <div className="swatches" role="radiogroup" aria-label="Accent">
          {(['default', ...Object.keys(ACCENTS)] as SettingsT['accent'][]).map((a) => (
            <button key={a} type="button" role="radio" aria-checked={(settings.accent ?? 'default') === a} aria-label={a} title={a} className="swatch" style={{ '--sw': swatch(a) } as CSSProperties} onClick={() => save({ accent: a })} />
          ))}
        </div>
      </SettingRow>
      <SettingRow label="Font">
        {(id) => (
          <select id={id} value={settings.fontFamily ?? 'system'} onChange={(e) => save({ fontFamily: e.target.value as SettingsT['fontFamily'] })}>
            <option value="system">System</option>
            <option value="inter">Inter</option>
            <option value="serif">Serif</option>
            <option value="mono">Monospace</option>
          </select>
        )}
      </SettingRow>
      <SettingRow label="Text size">
        {(id) => (
          <select id={id} value={settings.density ?? 'default'} onChange={(e) => save({ density: e.target.value as SettingsT['density'] })}>
            <option value="compact">Compact</option>
            <option value="default">Default</option>
            <option value="comfortable">Comfortable</option>
          </select>
        )}
      </SettingRow>
      {devMode && <SettingRow label="Corner radius">
        {(id) => (
          <select id={id} value={settings.radius ?? 'default'} onChange={(e) => save({ radius: e.target.value as SettingsT['radius'] })}>
            <option value="default">Default</option>
            <option value="sharp">Sharp</option>
            <option value="round">Round</option>
          </select>
        )}
      </SettingRow>}
      {devMode && <SettingRow label="Chat width">
        {(id) => (
          <select id={id} value={settings.chatWidth ?? 'default'} onChange={(e) => save({ chatWidth: e.target.value as SettingsT['chatWidth'] })}>
            <option value="narrow">Narrow</option>
            <option value="default">Default</option>
            <option value="wide">Wide</option>
          </select>
        )}
      </SettingRow>}
      {devMode && <SettingRow label="Message bubbles">
        {(id) => (
          <select id={id} value={settings.messageBubbles ?? 'auto'} onChange={(e) => save({ messageBubbles: e.target.value as SettingsT['messageBubbles'] })}>
            <option value="auto">Auto</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>
        )}
      </SettingRow>}
      <SettingRow label="Show document diffs for agent edits" desc="See what each Bot changed in a document, step through changes and undo one.">
        <Switch checked={settings.docDiffs !== false} label="Show document diffs for agent edits" onChange={(v) => void save({ docDiffs: v })} />
      </SettingRow>
      <SettingRow label="Dashboard style">
        {(id) => (
          <select id={id} value={settings.dashboardStyle ?? 'apple-hig'} onChange={(e) => save({ dashboardStyle: e.target.value as SettingsT['dashboardStyle'] })}>
            <option value="apple-hig">Default</option>
            <option value="editorial">Editorial</option>
            <option value="terminal">Compact</option>
            <option value="boathouse">Match Boathouse</option>
            <option value="custom">Custom</option>
          </select>
        )}
      </SettingRow>
      {settings.dashboardStyle === 'custom' && <StylePrompt save={save} />}
    </Sec>
  )
}

function StylePrompt({ save }: { save: Save }) {
  const { settings } = useApp()
  const [draft, setDraft] = useState(settings.dashboardStylePrompt ?? '')
  return (
    <SettingRow label="Custom style prompt" desc="Extra instructions for pages a Bot builds." block>
      {(id) => <textarea id={id} rows={6} maxLength={8000} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== (settings.dashboardStylePrompt ?? '')) void save({ dashboardStylePrompt: draft }) }} />}
    </SettingRow>
  )
}

function PromptSize({ save }: { save: Save }) {
  const { settings } = useApp()
  const value = resolvedGlobal(settings)
  const preset = presetOf(value)
  return (
    <SettingRow label="Prompt size" desc="Lean costs less and Generous remembers more.">
      {(id) => (
        <select id={id} aria-label="Prompt size" value={preset} onChange={(e) => {
          const p = e.target.value as ContextPresetId
          if (p !== 'lean' && p !== 'balanced' && p !== 'generous') return
          void save(toPatch(settings, { ...CONTEXT_PRESETS[p], contextIndex: value.contextIndex, retrieveExcerpts: value.retrieveExcerpts }))
        }}>
          {preset === 'custom' && <option value="custom">Custom</option>}
          {(Object.keys(PRESET_LABELS) as ContextPresetId[]).map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
        </select>
      )}
    </SettingRow>
  )
}

function Webhooks({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow label="Incoming webhooks">
      <Switch checked={settings.allowWebhooks !== false} label="Incoming webhooks" onChange={(v) => void save({ allowWebhooks: v })} />
    </SettingRow>
  )
}

const QUARTER_HOURS = Array.from({ length: 96 }, (_, i) => `${String(i >> 2).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`)
const clock = (t: string) => new Date(2000, 0, 1, +t.slice(0, 2), +t.slice(3)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** Morning note time. Off, or a time; changing the time while on leaves it on. */
function MorningNote() {
  type Cfg = { agentId: string | null; morning: { enabled: boolean; time: string; weekdaysOnly: boolean; notify: boolean; sections: Record<string, boolean> }; meetings: { enabled: boolean; leadMinutes: number; notify: boolean; related: boolean } }
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { setErr(null); req<Cfg>('GET', '/api/briefings/config').then(setCfg).catch(setErr) }, [])
  useEffect(() => { load() }, [load])
  if (!cfg) return <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
  const saveChoice = (choice: string) => {
    const prev = cfg
    const next = withMorningChoice(cfg, choice)
    setCfg(next); setErr(null)
    req<Cfg>('PUT', '/api/briefings/config', next).then(setCfg).catch((e) => { setCfg(prev); setErr(e) })
  }
  const times = QUARTER_HOURS.includes(cfg.morning.time) ? QUARTER_HOURS : [cfg.morning.time, ...QUARTER_HOURS]
  return (
    <>
      <ErrorBanner error={err} onRetry={() => saveChoice(morningValue(cfg.morning))} onDismiss={() => setErr(null)} />
      <SettingRow label={PLAIN.morningLabel} desc={PLAIN.morningHint}>
        {(id) => (
          <select id={id} aria-label={PLAIN.morningLabel} value={morningValue(cfg.morning)} onChange={(e) => saveChoice(e.target.value)}>
            <option value={MORNING_OFF}>Off</option>
            {times.map((t) => <option key={t} value={t}>{clock(t)}</option>)}
          </select>
        )}
      </SettingRow>
    </>
  )
}

const CHECK_HOURS = [1, 2, 3, 4, 6, 12]

/** Background check-ins that leave a note in the Inbox. "Run now" is for Dev mode. */
function ProactiveCheckins({ devMode, saveSettings }: { devMode: boolean; saveSettings: Save }) {
  type Cfg = { enabled: boolean; everyHours: number; idleCheckin: boolean }
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [ran, setRan] = useState<string | null>(null)
  const load = useCallback(() => { setErr(null); req<Cfg>('GET', '/api/proactive/config').then(setCfg).catch(setErr) }, [])
  useEffect(() => { load() }, [load])
  if (!cfg) return <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
  const save = (next: Cfg) => {
    const prev = cfg
    setCfg(next); setErr(null)
    req<Cfg>('PUT', '/api/proactive/config', next).then(setCfg).catch((e) => { setCfg(prev); setErr(e) })
  }
  const run = () => { setRan('Checking…'); req<{ published: number }>('POST', '/api/proactive/sweep').then((r) => setRan(r.published ? `Added ${r.published} to your Inbox` : 'Nothing new')).catch((e) => { setRan(null); setErr(e) }) }
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <SettingRow label="Proactive check-ins" desc="Now and then your Bot looks at your mail, calendar and tasks and leaves a note in the Inbox when something needs you. It never sends or books anything.">
        <Switch checked={cfg.enabled} label="Proactive check-ins" onChange={(enabled) => save({ ...cfg, enabled })} />
      </SettingRow>
      <SettingRow label="Check every" desc="How often it looks.">
        {(id) => (
          <select id={id} aria-label="Check every" value={cfg.everyHours} disabled={!cfg.enabled} onChange={(e) => save({ ...cfg, everyHours: Number(e.target.value) })}>
            {(CHECK_HOURS.includes(cfg.everyHours) ? CHECK_HOURS : [cfg.everyHours, ...CHECK_HOURS]).map((h) => <option key={h} value={h}>{h === 1 ? '1 hour' : `${h} hours`}</option>)}
          </select>
        )}
      </SettingRow>
      {cfg.enabled && <SchemaSettings id="proactive" save={saveSettings} />}
      {devMode && (
        <SettingRow label="Run a check now" desc={ran ?? 'Runs one check immediately.'}>
          <button className="btn" disabled={!cfg.enabled || ran === 'Checking…'} onClick={run}>Run now</button>
        </SettingRow>
      )}
    </>
  )
}

/** Long replies kept as files. The switch lives in General, in plain words. */
function SaveLongReplies() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => { api.libraryAutoSave().then((s) => setOn(s.autoSave)).catch(() => setOn(null)) }, [])
  if (on === null) return null
  const set = (v: boolean) => { setOn(v); api.setLibraryAutoSave(v).catch(() => setOn(!v)) }
  return (
    <SettingRow label="Save long replies as files">
      <Switch checked={on} label="Save long replies as files" onChange={set} />
    </SettingRow>
  )
}

function Notifications({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow label="Notifications">
      <Switch checked={settings.budget.ntfy} label="Notifications" onChange={(v) => void save({ budget: { ...settings.budget, ntfy: v } })} />
    </SettingRow>
  )
}

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const ZONES: string[] = [...new Set([...((Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []), 'UTC', LOCAL_ZONE])].sort()

const AUTO_ZONE = 'Auto (this Mac)'

function TimezoneSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow label="Timezone">
      {(id) => (
        <Combobox id={id} label="Timezone" value={settings.timezone || AUTO_ZONE} options={[AUTO_ZONE, ...ZONES]} onChange={(v) => save({ timezone: v === AUTO_ZONE ? '' : v })} />
      )}
    </SettingRow>
  )
}

/** Desktop-local on/off preference; shows the error if the main process rejects it. */
function LocalSwitch({ label, hint, checked, set }: { label: string; hint?: string; checked: boolean; set(v: boolean): Promise<void> }) {
  const [err, setErr] = useState<string | null>(null)
  return (
    <SettingRow label={label} desc={hint}>
      <>
        <Switch checked={checked} label={label} onChange={(v) => { setErr(null); set(v).catch((e) => setErr(errText(e))) }} />
        {err && <span className="error-text" role="alert">{err}</span>}
      </>
    </SettingRow>
  )
}

function LoopLog() {
  const [lines, setLines] = useState<string[] | null>(null)
  const [errors, setErrors] = useState<Awaited<ReturnType<typeof api.recentErrors>> | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => {
    setErr(null)
    api.loopLog().then(setLines).catch((e) => { setErr(e); setLines([]) })
    api.recentErrors().then(setErrors).catch((e) => { setErr(e); setErrors([]) })
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { // new crashes show up live
    const t = setInterval(() => { api.recentErrors().then(setErrors).catch(() => {}) }, 5000)
    return () => clearInterval(t)
  }, [])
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
      <SettingRow label="Local execution" desc="Whether a Bot may run commands on this Mac.">
        {(id) => (
          <>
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
            {err && <span className="error-text" role="alert">{err}</span>}
          </>
        )}
      </SettingRow>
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

const LEVELS: Record<Autonomy, { label: string; desc: string }> = {
  high: { label: 'High autonomy', desc: 'Acts on anything reversible and tells you after, with Undo.' },
  balanced: { label: 'Balanced', desc: 'A reviewer model checks writes and sends.' },
  careful: { label: 'Ask me first', desc: 'Asks before every write.' },
}

function goto(target: string, app?: string) {
  if (app) { openAppNext(app); emit('apps:open') }
  emit('navigate', target)
}

function AutonomyPage({ save, devMode }: { save: Save; devMode: boolean }) {
  const { settings } = useApp()
  const shown = displayedAutonomy(settings)
  const a = settings.assistant ?? DEFAULT_ASSISTANT
  const link = (label: string, run: () => void) => <button type="button" className="btn sm" onClick={run}>{label}</button>
  return (
    <>
      <Sec title="Autonomy">
        <SettingRow label="How much the Bot does on its own" desc={shown === 'custom' ? 'Some switches below are set by hand (Set these myself). Pick a level to reset them.' : LEVELS[shown].desc}>
          {(id) => (
            <select id={id} aria-label="Autonomy level" value={shown} onChange={(e) => {
              const l = e.target.value as Autonomy
              if (!(AUTONOMY_LEVELS as readonly string[]).includes(l)) return
              const p = autonomyPatch(l)
              void save({ ...p, assistant: { ...a, decide: p.assistant.decide }, autoReview: { ...settings.autoReview, isEnabled: p.autoReview.isEnabled } })
            }}>
              {shown === 'custom' && <option value="custom">Custom</option>}
              {AUTONOMY_LEVELS.map((l) => <option key={l} value={l}>{LEVELS[l].label}</option>)}
            </select>
          )}
        </SettingRow>
        {(devMode || settings.autonomyOverride) && (
          <SettingRow label="Set these myself" desc="Advanced. Off: the level sets the switches below.">
            <Switch checked={!!settings.autonomyOverride} label="Set these myself" onChange={(v) => save({ autonomyOverride: v })} />
          </SettingRow>
        )}
      </Sec>
      <Sec title="Needs your OK"><Waiting /></Sec>
      <Sec title="Standing permissions"><StandingPermissions /></Sec>
      <Sec title="Trusted domains"><TrustedDomains save={save} /></Sec>
      <Sec title="Always ask me before"><DangerList save={save} /></Sec>
      <Sec title="Standing rules">
        <AutoReview save={save} />
        <SettingRow label="Messages allowed recipients" desc="People the Bot may text without asking.">{link('Open Messages', () => goto('apps', 'imessage'))}</SettingRow>
        <SettingRow label="Google accounts" desc="What each account may do, from read-only to sending.">{link('Open Google', () => goto('apps', 'google'))}</SettingRow>
      </Sec>
      <Sec title="Interrupted work"><ResumeSetting /></Sec>
      <Sec title="Activity">
        <SettingRow label="Automated actions" desc="What the Bot did on its own, with Undo.">{link('View activity', () => { openAutomatedNext(); goto('activity') })}</SettingRow>
      </Sec>
      {devMode && <Sec title="Per-action approvals"><ApprovalSection save={save} /><Corrections /><QuickChecks save={save} part="model" /></Sec>}
    </>
  )
}

/** Every approval still waiting on the owner, with the quick answers the inbox offers and a Deny all. */
function Waiting() {
  const { agents, openHref } = useApp()
  const [rows, setRows] = useState<PendingApproval[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [inflight, setInflight] = useState<string | null>(null)
  /** A poll that succeeds clears the error; the refresh after an action keeps the action's own error. */
  const load = useCallback((keepErr?: boolean) => { api.pendingApprovals().then((r) => { setRows(r); if (keepErr !== true) setErr(null) }).catch((e) => setErr(errText(e))) }, [])
  // ponytail: polls while open (approval entries don't ride the live stream as a list); upgrade path: subscribe to inbox events.
  useEffect(() => { load(); const t = setInterval(() => load(), 3000); return () => clearInterval(t) }, [load])
  const act = (key: string, f: () => Promise<unknown>) => {
    if (inflight) return
    setErr(null); setInflight(key)
    f().then(() => setErr(null), (e) => setErr(errText(e))).finally(() => { setInflight(null); load(true) })
  }
  return (
    <>
      <p className="hint desc">Requests the Bots are waiting on. Answer them here or clear the lot.</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {rows.length === 0 && <span className="hint">Nothing is waiting.</span>}
      {rows.map((r) => (
        <div key={r.approvalId} className="row gap">
          <div className="grow stack">
            <span className="item-title">{agents.find((a) => a.id === r.botId)?.name ?? 'Bot'}: {r.title}</span>
            <span className="hint truncate">{r.summary}</span>
          </div>
          {r.inline ? (
            <>
              <button type="button" className="btn sm primary" disabled={!!inflight} onClick={() => act(r.approvalId, () => api.inboxAction(`approval:${r.approvalId}`, 'allow-once'))}>Approve</button>
              <button type="button" className="btn sm" disabled={!!inflight} onClick={() => act(r.approvalId, () => api.inboxAction(`approval:${r.approvalId}`, 'deny'))}>Deny</button>
            </>
          ) : <button type="button" className="btn sm" onClick={() => openHref(r.href)}>Open</button>}
        </div>
      ))}
      {rows.length > 0 && <div><button type="button" className="btn sm" disabled={!!inflight} onClick={() => act('all', api.denyAllApprovals)}>Deny all</button></div>}
    </>
  )
}

/** Tools the owner chose to always allow, per Bot (set with "Always allow" on an approval card). */
function StandingPermissions() {
  const { agents } = useApp()
  const rows = agents.flatMap((a) => (a.allowTools ?? []).map((tool) => ({ a, tool })))
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      <p className="hint desc">Tools a Bot may use without asking. Sends and other forced requests still ask.</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {rows.length === 0 && <span className="hint">None yet.</span>}
      {rows.map(({ a, tool }) => (
        <div key={`${a.id}:${tool}`} className="row gap">
          <span className="grow">{a.name}: <code>{tool}</code></span>
          <button type="button" className="btn sm ghost" aria-label={`Remove ${tool} for ${a.name}`} onClick={() => api.updateAgent(a.id, { allowTools: (a.allowTools ?? []).filter((t) => t !== tool) }).then(() => setErr(null)).catch((e) => setErr(errText(e)))}>Remove</button>
        </div>
      ))}
    </>
  )
}

function TrustedDomains({ save }: { save: Save }) {
  const { settings } = useApp()
  const list = settings.trustedDomains ?? []
  const [draft, setDraft] = useState('')
  const add = () => { if (draft.trim()) { void save({ trustedDomains: [...list, draft.trim()] }); setDraft('') } }
  return (
    <>
      <p className="hint desc">Web fetch, search and Chrome skip approval on these sites, even after reading untrusted content. Chrome matches each entry's exact host; web fetch and search also cover its subdomains.</p>
      {list.map((d) => (
        <div key={d} className="row gap">
          <span className="grow">{d}</span>
          <button type="button" className="btn sm ghost" aria-label={`Remove ${d}`} onClick={() => void save({ trustedDomains: list.filter((x) => x !== d) })}>Remove</button>
        </div>
      ))}
      <div className="row gap">
        <input className="grow" aria-label="Add a trusted domain" placeholder="github.com or *.example.org" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <button type="button" className="btn sm" onClick={add}>Add</button>
      </div>
    </>
  )
}

function ApprovalSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <p className="hint">How each kind of action is handled, with per-tool choices on the Apps tab.{!settings.autonomyOverride && ' Your autonomy level sets these; the danger list and rules below still apply.'}</p>
      {SURFACES.map((s: Surface) => (
        <SettingRow key={s} label={SURFACE_TITLES[s]}>
          {(id) => (
            <select id={id} disabled={!settings.autonomyOverride} value={settings.approvalModes[s]} onChange={(e) => save({ approvalModes: { ...settings.approvalModes, [s]: e.target.value as Mode } })}>
              {!MODES.includes(settings.approvalModes[s]) && <option value={settings.approvalModes[s]}>Unknown ({settings.approvalModes[s]})</option>}
              {MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
            </select>
          )}
        </SettingRow>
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
      <SettingRow label="Let the Bot decide" desc={settings.autonomyOverride ? 'Auto-approves tool calls except the ones checked below.' : 'Set by your autonomy level.'}>
        <Switch disabled={!settings.autonomyOverride} checked={a.decide} label="Let the Bot decide" onChange={(v) => save({ assistant: { ...a, decide: v } })} />
      </SettingRow>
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
    api.memories(main.id).then((ms) => { setErr(null); setRows(ms.filter((m) => m.scope === 'bot' && m.text.startsWith('Correction: ')).map((m) => ({ id: m.id, text: m.text, draft: m.text.slice('Correction: '.length) }))) }).catch((e) => setErr(errText(e)))
  }, [main])
  useEffect(() => { load() }, [load])
  if (!main) return null
  const saveRow = async (row: { id: string; draft: string }) => {
    const text = `Correction: ${row.draft.trim()}`.slice(0, 280)
    try {
      await api.remember(main.id, text) // save first: a failed save must not lose the old correction
      await api.deleteMemory(row.id)
      setErr(null)
      load()
    } catch (e) { setErr(errText(e)) }
  }
  return (
    <div className="stack gap">
      <span className="item-title">Corrections</span>
      <span className="hint desc">Corrections this Bot picked up from chat. It applies them next time.</span>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {rows.length === 0 && <span className="hint">None yet.</span>}
      {rows.map((row) => (
        <div key={row.id} className="row gap">
          <input className="grow" aria-label="Correction" value={row.draft} onChange={(e) => setRows((rs) => rs.map((r) => r.id === row.id ? { ...r, draft: e.target.value } : r))} />
          <button type="button" className="btn sm" onClick={() => void saveRow(row)}>Save</button>
          <button type="button" className="btn sm ghost" onClick={() => void askConfirm({ title: 'Delete this correction?', body: row.text.slice('Correction: '.length), confirmLabel: 'Delete', danger: true }).then((ok) => ok ? api.deleteMemory(row.id).then(load) : undefined).catch((e) => setErr(errText(e)))}>Delete</button>
        </div>
      ))}
    </div>
  )
}

function AutoReview({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <SettingRow label="Review actions automatically" desc={settings.autonomyOverride ? 'A second pass checks actions before they run.' : 'Set by your autonomy level.'}>
        <Switch
          disabled={!settings.autonomyOverride}
          checked={settings.autoReview.isEnabled} label="Review actions automatically"
          onChange={(v) => save({ autoReview: { ...settings.autoReview, isEnabled: v } })}
        />
      </SettingRow>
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

/** What to do with work a crash, quit or sleep cut off. */
function ResumeSetting() {
  const { autoResume } = useRecovery()
  const [err, setErr] = useState<string | null>(null)
  return (
    <SettingRow label="Resume interrupted work on launch" desc="Automatic resumption still respects each Bot's autonomy level.">
      {(id) => (
        <>
          <select id={id} aria-label="Resume interrupted work on launch" value={autoResume} onChange={(e) => { setErr(null); setAutoResume(e.target.value as AutoResume).catch((x) => setErr(errText(x))) }}>
            <option value="ask">Ask me</option>
            <option value="auto">Automatically</option>
          </select>
          {err && <span className="error-text"> {err}</span>}
        </>
      )}
    </SettingRow>
  )
}
