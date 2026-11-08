import {
  AUTONOMY_LEVELS, AUTO_REVIEW_LIMITS, DANGER_IDS, DANGER_LABELS, DEFAULT_ASSISTANT, MODES, SURFACES, SURFACE_TITLES,
  ACCENTS, THEMES, autonomyPatch, themeById, type Autonomy, type DangerId, type Mode, type PermissionLevel, type Settings as SettingsT, type Surface,
} from '@boathouse/protocol'
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type FC, type KeyboardEvent, type ReactNode } from 'react'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { emit } from '../lib/bus'
import { themeAttrs, themeVars } from '../lib/appearance'
import { formatRelative, formatUsd } from '../lib/format'
import { pendingApprovals } from '../lib/inbox'
import { validateNewRule } from '../lib/rules'
import { askConfirm, Banner, Combobox, EmptyState, Switch, useNow } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { Splitter, usePane } from '../components/Splitter'
import { ADVANCED_PAGES, SETTINGS_PAGES, currentSettingsPage, displayedAutonomy, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { openAppNext, openAutomatedNext } from '../lib/tour'
import { PLAIN } from '../lib/plain'
import { shownError } from '../lib/visibility'
import { ModelSelect, useProviders } from '../components/ModelSelect'
import { Activity } from './Activity'
import { ErrorBanner, Sec, type Save } from './common'
import { SettingRow, Tag, rowShown } from './settingRow'
import { LimitsPage, ModelsPage, ServerSection } from './SettingsAdvanced'
import { ContextPage } from './SettingsContext'
import { Placed } from '../components/PluginSurfaces'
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
  health: { label: 'Health', icon: 'globe' },
  loop: { label: 'Loop log', icon: 'activity' },
  rawhealth: { label: 'Raw health', icon: 'activity' },
}

// nav.ts SETTINGS_PAGES owns tab order; a page with neither a core nor a plugin entry gets no tab.
const PAGES: { id: SettingsPage; label: string; icon: IconName }[] = SETTINGS_PAGES.flatMap((id) => {
  const e = CORE_PAGES[id] ?? PLUGIN_PAGES[id]
  return e ? [{ id, label: e.label, icon: e.icon }] : []
})

const NAV_MAX = () => 320

export function Settings() {
  const nav = usePane('boathouse.settingsNavWidth', 200, 150, NAV_MAX)
  const { settings, patchSettings, devMode, setDevMode, page, setPage } = useApp()
  const interrupted = pending(useRecovery().items).length
  const [err, setErr] = useState<string | null>(null)
  const allowed = visibleSettingsPages(devMode)
  const pages = PAGES.filter((p) => allowed.includes(p.id))
  const cur = currentSettingsPage(page, pages.map((p) => p.id))
  const Active = PLUGIN_PAGES[cur]?.Page

  /** Optimistic save (context applies it immediately); on failure show the error. patchSettings re-reads the server's settings when a write fails, so the page shows what was saved. No write-back of the old values: a reply lost to a reload or a dropped connection may mean the write did land, and the write-back would revert it. */
  const save: Save = async (patch) => {
    setErr(null)
    try { await patchSettings(patch) } catch (e) { setErr(errText(e)) }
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
              <TimezoneSection save={save} />
            </Sec>
            <Placed title="Logins" place="logins" setting="general.logins" />
            <Sec title="Dev mode and setup">
              <LocalSwitch setting="general.dev-mode" label={PLAIN.devLabel} hint={PLAIN.devHint} checked={devMode} set={setDevMode} />
              <SettingRow setting="general.setup" label="Setup" desc="Walk through sign-in, apps, permissions and your first Bot again.">
                <button className="btn" onClick={() => void api.resetOnboarding().then(() => emit('open-onboarding')).catch(notifyError)}>Set up again</button>
              </SettingRow>
            </Sec>
            </>
          )}
          {cur === 'appearance' && <><Appearance save={save} /><Placed title="Avatar" place="appearance" /></>}
          {cur === 'apps' && <Apps />}
          {Active && <Active save={save} devMode={devMode} />}
          
          {cur === 'usage' && <Usage />}
          {cur === 'activity' && <Activity />}
          {cur === 'loop' && <LoopLog />}
          {cur === 'rawhealth' && <HealthPage save={save} />}
          {cur === 'models' && <ModelsPage save={save} />}
          {cur === 'context' && <ContextPage save={save} />}
          {cur === 'autonomy' && <AutonomyPage save={save} devMode={devMode} />}
          {cur === 'limits' && <LimitsPage save={save} />}
          {cur === 'health' && (
            <Sec title="Health">
              <Tag setting="health.checklist"><SetupChecklist /></Tag>
              {rowShown('health.server', devMode) && <Tag setting="health.server"><ServerSection /></Tag>}
              <KillSwitch />
              <LocalExecution />
              <Webhooks save={save} />
              {rowShown('health.raw-link', devMode) && <SettingRow setting="health.raw-link" label="Raw health" desc="Crashes, failed wakes and stuck jobs from the last 24 hours."><button className="btn sm" onClick={() => setPage('rawhealth')}>Open Raw health</button></SettingRow>}
            </Sec>
          )}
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
  const { settings } = useApp()
  // Painted from the theme data, never var(--accent): that mirrors whatever is picked and made the default swatch unidentifiable.
  const def = themeById(themeAttrs(settings.theme, window.matchMedia('(prefers-color-scheme: dark)').matches).id)
  const swatch = (a: SettingsT['accent']): string => a === 'default' ? def.t.accent : ACCENTS[a as keyof typeof ACCENTS][def.base === 'dark' ? 'd' : 'l'][0]
  return (
    <Sec title="Appearance">
      <SettingRow setting="appearance.theme" label="Theme" block>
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
      <SettingRow setting="appearance.accent" label="Accent" block>
        <div className="swatches" role="radiogroup" aria-label="Accent">
          {(['default', ...Object.keys(ACCENTS)] as SettingsT['accent'][]).map((a) => (
            <button key={a} type="button" role="radio" aria-checked={(settings.accent ?? 'default') === a} aria-label={a} title={a} className="swatch" style={{ '--sw': swatch(a) } as CSSProperties} onClick={() => save({ accent: a })} />
          ))}
        </div>
      </SettingRow>
      <SettingRow setting="appearance.font" label="Font">
        {(id) => (
          <select id={id} value={settings.fontFamily ?? 'system'} onChange={(e) => save({ fontFamily: e.target.value as SettingsT['fontFamily'] })}>
            <option value="system">System</option>
            <option value="inter">Inter</option>
            <option value="serif">Serif</option>
            <option value="mono">Monospace</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="appearance.text-size" label="Text size">
        {(id) => (
          <select id={id} value={settings.density ?? 'default'} onChange={(e) => save({ density: e.target.value as SettingsT['density'] })}>
            <option value="compact">Compact</option>
            <option value="default">Default</option>
            <option value="comfortable">Comfortable</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="appearance.corner-radius" label="Corner radius">
        {(id) => (
          <select id={id} value={settings.radius ?? 'default'} onChange={(e) => save({ radius: e.target.value as SettingsT['radius'] })}>
            <option value="default">Default</option>
            <option value="sharp">Sharp</option>
            <option value="round">Round</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="appearance.chat-width" label="Chat width">
        {(id) => (
          <select id={id} value={settings.chatWidth ?? 'default'} onChange={(e) => save({ chatWidth: e.target.value as SettingsT['chatWidth'] })}>
            <option value="narrow">Narrow</option>
            <option value="default">Default</option>
            <option value="wide">Wide</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="appearance.bubbles" label="Message bubbles">
        {(id) => (
          <select id={id} value={settings.messageBubbles ?? 'auto'} onChange={(e) => save({ messageBubbles: e.target.value as SettingsT['messageBubbles'] })}>
            <option value="auto">Auto</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="appearance.doc-diffs" label="Show document diffs for agent edits" desc="See what each Bot changed in a document, step through changes and undo one.">
        <Switch checked={settings.docDiffs !== false} label="Show document diffs for agent edits" onChange={(v) => void save({ docDiffs: v })} />
      </SettingRow>
      <SettingRow setting="appearance.dashboard-style" label="Dashboard style">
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
    <SettingRow setting="appearance.style-prompt" label="Custom style prompt" desc="Extra instructions for pages a Bot builds." block>
      {(id) => <textarea id={id} rows={6} maxLength={8000} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== (settings.dashboardStylePrompt ?? '')) void save({ dashboardStylePrompt: draft }) }} />}
    </SettingRow>
  )
}

function Webhooks({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="health.webhooks" label="Incoming webhooks">
      <Switch checked={settings.allowWebhooks !== false} label="Incoming webhooks" onChange={(v) => void save({ allowWebhooks: v })} />
    </SettingRow>
  )
}

function Notifications({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="general.notifications" label="Notifications">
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
    <SettingRow setting="general.timezone" label="Timezone">
      {(id) => (
        <Combobox id={id} label="Timezone" value={settings.timezone || AUTO_ZONE} options={[AUTO_ZONE, ...ZONES]} onChange={(v) => save({ timezone: v === AUTO_ZONE ? '' : v })} />
      )}
    </SettingRow>
  )
}

/** Desktop-local on/off preference; shows the error if the main process rejects it. */
function LocalSwitch({ setting, label, hint, checked, set }: { setting: string; label: string; hint?: string; checked: boolean; set(v: boolean): Promise<void> }) {
  const [err, setErr] = useState<string | null>(null)
  return (
    <SettingRow setting={setting} label={label} desc={hint}>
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
        <Tag setting="loop.log">
          <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
          <div><button className="btn sm" onClick={load}>Refresh</button></div>
          <pre className="pane-instructions">{lines?.length ? lines.join('\n') : lines ? 'Empty' : ''}</pre>
        </Tag>
      </Sec>
      <Sec title="Recent errors">
        <Tag setting="loop.errors">{errors ? <RecentErrors rows={errors} /> : null}</Tag>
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
    <div className="field" data-setting="health.kill-switch">
      <div className="row gap-3">
        <span className={`dot ${halted ? 'idle' : 'ok'}`} aria-hidden="true" />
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
      <SettingRow setting="health.local-exec" label="Local execution" desc="Whether a Bot may run commands on this Mac.">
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
  const { settings, inbox } = useApp()
  const waiting = pendingApprovals(inbox).length
  const shown = displayedAutonomy(settings)
  const a = settings.assistant ?? DEFAULT_ASSISTANT
  const link = (label: string, run: () => void) => <button type="button" className="btn sm" onClick={run}>{label}</button>
  return (
    <>
      <Sec title="Autonomy">
        <SettingRow setting="autonomy.level" label="How much the Bot does on its own" desc={shown === 'custom' ? 'Some switches below are set by hand (Set these myself). Pick a level to reset them.' : LEVELS[shown].desc}>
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
        {/* registry: autonomy.override. Shown in Dev mode OR once already on, so it stays a hand-written check. */}
        {(devMode || settings.autonomyOverride) && (
          <SettingRow setting="autonomy.override" label="Set these myself" desc="Advanced. Off: the level sets the switches below.">
            <Switch checked={!!settings.autonomyOverride} label="Set these myself" onChange={(v) => save({ autonomyOverride: v })} />
          </SettingRow>
        )}
      </Sec>
      <Sec title="Needs your OK">
        <SettingRow setting="autonomy.waiting" label="Waiting on you" desc={waiting === 0 ? 'Nothing is waiting.' : `${waiting} ${waiting === 1 ? 'request is' : 'requests are'} waiting in Inbox.`}>{link('Open Inbox', () => goto('inbox'))}</SettingRow>
      </Sec>
      <Sec title="Always ask me before"><DangerList save={save} /></Sec>
      <Sec title="Standing rules">
        <AutoReview save={save} />
        <SettingRow setting="autonomy.messages-link" label="Messages allowed recipients" desc="People the Bot may text without asking.">{link('Open Messages', () => goto('apps', 'imessage'))}</SettingRow>
        <SettingRow setting="autonomy.google-link" label="Google accounts" desc="What each account may do, from read-only to sending.">{link('Open Google', () => goto('apps', 'google'))}</SettingRow>
      </Sec>
      <Sec title="Exceptions">
        <StandingPermissions />
        <TrustedDomains save={save} />
        <SkipPermissions />
      </Sec>
      <Sec title="Interrupted work"><ResumeSetting /></Sec>
      <Sec title="Activity">
        <SettingRow setting="autonomy.activity-link" label="Automated actions" desc="What the Bot did on its own, with Undo.">{link('View activity', () => { openAutomatedNext(); goto('activity') })}</SettingRow>
      </Sec>
      {rowShown('autonomy.corrections', devMode) && <Sec title="Per-action approvals"><ApprovalSection save={save} /><Tag setting="autonomy.corrections"><Corrections /></Tag><QuickChecks save={save} part="model" setting="autonomy.quick-model" /></Sec>}
    </>
  )
}

/** Bots running with Skip permissions. Read-only list: it can be turned off here, never on. */
function SkipPermissions() {
  const { agents, refreshAgents } = useApp()
  const rows = agents.filter((a) => a.skipPermissions)
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="stack gap" data-setting="autonomy.skip-permissions">
      <span className="item-title">Skip permissions by Bot</span>
      <p className="hint desc">Bots that run without asking, set in the message box.</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {rows.length === 0 && <span className="hint">None.</span>}
      {rows.map((a) => (
        <div key={a.id} className="row gap">
          <span className="grow">{a.name}</span>
          <button type="button" className="btn sm ghost" aria-label={`Turn off skip permissions for ${a.name}`} onClick={() => api.updateAgent(a.id, { skipPermissions: false }).then(() => { setErr(null); return refreshAgents() }).catch((e) => setErr(errText(e)))}>Turn off</button>
        </div>
      ))}
    </div>
  )
}

/** Tools the owner chose to always allow, per Bot (set with "Always allow" on an approval card). */
function StandingPermissions() {
  const { agents } = useApp()
  const rows = agents.flatMap((a) => (a.allowTools ?? []).map((tool) => ({ a, tool })))
  const [err, setErr] = useState<string | null>(null)
  return (
    <Tag setting="autonomy.standing">
      <p className="hint desc">Tools a Bot may use without asking. Sends and other forced requests still ask.</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {rows.length === 0 && <span className="hint">None yet.</span>}
      {rows.map(({ a, tool }) => (
        <div key={`${a.id}:${tool}`} className="row gap">
          <span className="grow">{a.name}: <code>{tool}</code></span>
          <button type="button" className="btn sm ghost" aria-label={`Remove ${tool} for ${a.name}`} onClick={() => api.updateAgent(a.id, { allowTools: (a.allowTools ?? []).filter((t) => t !== tool) }).then(() => setErr(null)).catch((e) => setErr(errText(e)))}>Remove</button>
        </div>
      ))}
    </Tag>
  )
}

function TrustedDomains({ save }: { save: Save }) {
  const { settings } = useApp()
  const list = settings.trustedDomains ?? []
  const [draft, setDraft] = useState('')
  const add = () => { if (draft.trim()) { void save({ trustedDomains: [...list, draft.trim()] }); setDraft('') } }
  return (
    <Tag setting="autonomy.trusted-domains">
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
    </Tag>
  )
}

function ApprovalSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <p className="hint">How each kind of action is handled, with per-tool choices on the Apps tab.{!settings.autonomyOverride && ' Your autonomy level sets these; the danger list and rules below still apply.'}</p>
      {SURFACES.map((s: Surface) => (
        <SettingRow key={s} setting={`autonomy.mode.${s}`} label={SURFACE_TITLES[s]}>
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
      <SettingRow setting="autonomy.decide" label="Let the Bot decide" desc={settings.autonomyOverride ? 'Auto-approves tool calls except the ones checked below.' : 'Set by your autonomy level.'}>
        <Switch disabled={!settings.autonomyOverride} checked={a.decide} label="Let the Bot decide" onChange={(v) => save({ assistant: { ...a, decide: v } })} />
      </SettingRow>
      <Tag setting="autonomy.danger">
        {DANGER_IDS.map((id) => (
          <label key={id} className="check"><input type="checkbox" checked={a.danger.includes(id)} onChange={() => toggle(id)} /> {DANGER_LABELS[id]}</label>
        ))}
      </Tag>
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
      <SettingRow setting="autonomy.auto-review" label="Review actions automatically" desc={settings.autonomyOverride ? 'A second pass checks actions before they run.' : 'Set by your autonomy level.'}>
        <Switch
          disabled={!settings.autonomyOverride}
          checked={settings.autoReview.isEnabled} label="Review actions automatically"
          onChange={(v) => save({ autoReview: { ...settings.autoReview, isEnabled: v } })}
        />
      </SettingRow>
      <RuleList
        setting="autonomy.allow-rules"
        title="Allow rules"
        rules={settings.autoReview.allowInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, allowInstructions: r } })}
      />
      <RuleList
        setting="autonomy.block-rules"
        title="Block rules"
        rules={settings.autoReview.blockInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, blockInstructions: r } })}
      />
    </>
  )
}

function RuleList({ setting, title, rules, onChange }: { setting: string; title: string; rules: string[]; onChange(r: string[]): void }) {
  const [draft, setDraft] = useState('')
  const problem = draft.trim() ? validateNewRule(rules, draft) : null
  const add = () => {
    if (validateNewRule(rules, draft)) return
    onChange([...rules, draft.trim()])
    setDraft('')
  }
  return (
    <div className="stack gap" data-setting={setting}>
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
    <SettingRow setting="autonomy.resume" label="Resume interrupted work on launch" desc="Automatic resumption still respects each Bot's autonomy level.">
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
