import {
  ACCENTS, themeById, type Settings as SettingsT,
} from '@boathouse/protocol'
import { useCallback, useEffect, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { emit } from '../lib/bus'
import { themeAttrs } from '../lib/appearance'
import { Banner, Combobox, Segmented, Switch } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { Splitter, usePane } from '../components/Splitter'
import { ADVANCED_PAGES, SETTINGS_PAGES, currentSettingsPage, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { PLAIN } from '../lib/plain'
import { shownError } from '../lib/visibility'
import { ErrorBanner, MoreSec, Sec, type Save, type SettingsBlock } from './common'
import { SettingRow } from './settingRow'
import { FallbackModel, LimitsPage, ModelDefaults, ModelEngines, ModelsAdvanced, ProvidersSec, ServerSection } from './SettingsAdvanced'
import { EnginesPage } from './SettingsEngines'
import { AppViewBlock } from '../components/apps/AppViewBlock'
import { NotifySetup } from '../components/apps/NotifySetup'
import { ContextPage } from './SettingsContext'
import { SystemPromptView } from '../components/SystemPromptView'
import { Placed } from '../components/PluginSurfaces'
import { Apps } from './Apps'
import { DevCaps, Usage } from './Usage'
import { Spending } from './SettingsSpending'
import { ApprovalTuning, ResumeSetting, SafetyPage } from './SettingsSafety'
import { SettingsSearch } from './SettingsSearch'
import { RecentErrors } from './RecentErrors'
import { HealthPage, NeedsAttention } from './Health'
import { SetupChecklist } from '../components/SetupChecklist'
import { MemoryTuning } from '../plugins/memory/SettingsMemory'

// plugins/<id>/settings.tsx exports `settingsPages`: blocks that join a core page. No edit here to add a plugin's.
const BLOCKS: SettingsBlock[] = Object.values(import.meta.glob<{ settingsPages: Record<string, SettingsBlock> }>('../plugins/*/settings.tsx', { eager: true })).flatMap((m) => Object.values(m.settingsPages))

/** Core owns the page list, labels and order; plugins only add blocks to a page. */
const CORE_PAGES: Record<SettingsPage, { label: string; icon: IconName }> = {
  general: { label: 'General', icon: 'settings' },
  models: { label: 'Models', icon: 'sparkle' },
  safety: { label: 'Safety', icon: 'lock' },
  connections: { label: 'Connections', icon: 'apps' },
  voice: { label: 'Voice & shortcuts', icon: 'mic' },
  advanced: { label: 'Advanced', icon: 'tool' },
  'advanced/tuning': { label: 'Agent tuning', icon: 'activity' },
  'advanced/engines': { label: 'Engines & Macs', icon: 'terminal' },
  'advanced/server': { label: 'Server & logs', icon: 'globe' },
}

// nav.ts SETTINGS_PAGES owns tab order.
const PAGES: { id: SettingsPage; label: string; icon: IconName }[] = SETTINGS_PAGES.map((id) => ({ id, ...CORE_PAGES[id] }))

/** The plugin blocks that join `page`, after the page's own sections. */
function PluginBlocks({ page, save, devMode }: { page: SettingsPage; save: Save; devMode: boolean }) {
  return <>{BLOCKS.filter((b) => b.page === page).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((b, i) => <b.Page key={i} save={save} devMode={devMode} />)}</>
}

const NAV_MAX = () => 320

export function Settings() {
  const nav = usePane('boathouse.settingsNavWidth', 200, 150, NAV_MAX)
  const { patchSettings, devMode, setDevMode, page, setPage } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [appOpen, setAppOpen] = useState(false)
  const [usage, setUsage] = useState(false)
  const [engineOpen, setEngineOpen] = useState(false)
  const allowed = visibleSettingsPages(devMode)
  const pages = PAGES.filter((p) => allowed.includes(p.id))
  const cur = currentSettingsPage(page, pages.map((p) => p.id))

  /** Optimistic save (context applies it immediately); on failure show the error. patchSettings re-reads the server's settings when a write fails, so the page shows what was saved. No write-back of the old values: a reply lost to a reload or a dropped connection may mean the write did land, and the write-back would revert it. */
  const save: Save = async (patch) => {
    setErr(null)
    try { await patchSettings(patch) } catch (e) { setErr(errText(e)) }
  }
  const blocks = <PluginBlocks page={cur} save={save} devMode={devMode} />

  // ArrowUp/Down moves focus between pages; Enter / click selects.
  const arrows = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const t = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    t[t.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
    e.preventDefault()
  }
  const tab = (p: (typeof PAGES)[number]) => (
    <button key={p.id} role="tab" aria-label={p.label} aria-selected={p.id === cur} tabIndex={p.id === cur ? 0 : -1} onClick={() => setPage(p.id)}>
      <Icon name={p.icon} size={15} />
      <span className="grow">{p.label}</span>
    </button>
  )
  const main = pages.filter((p) => !ADVANCED_PAGES.includes(p.id) && p.id !== 'advanced')
  const adv = pages.filter((p) => ADVANCED_PAGES.includes(p.id))
  const advanced = pages.find((p) => p.id === 'advanced')!

  return (
    <div className="settings">
      <div className="set-nav-wrap" style={{ width: nav.size }}>
      <Splitter pane={nav} edge="right" label="Resize settings sidebar" />
      <div className={devMode ? 'set-nav' : 'set-nav plain'} role="tablist" aria-orientation="vertical" aria-label="Settings pages" onKeyDown={arrows}>
        {main.map(tab)}
        <div className="set-divider" role="presentation" />
        {tab(advanced)}
        {adv.length > 0 && <div className="set-group" role="presentation">Dev mode</div>}
        {adv.map(tab)}
      </div>
      </div>
      <div className="settings-body">
        <div className="settings-page">
          <SettingsSearch />
          <select className="set-select" aria-label="Settings page" value={cur} onChange={(e) => setPage(e.target.value as SettingsPage)}>
            {main.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            <option value={advanced.id}>{advanced.label}</option>
            {adv.length > 0 && <optgroup label="Dev mode">{adv.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>}
          </select>
          {err && <Banner kind="error" onDismiss={() => setErr(null)}>{shownError(err, devMode)}</Banner>}
          {cur === 'general' && (
            <>
            <NeedsAttention />
            <Appearance save={save} />
            <Placed title="Menu bar pill" place="notch" />
            <Placed title="Avatar" place="appearance" />
            <MoreSec><AppearanceMore save={save} /></MoreSec>
            <Placed title="Browser" place="browser" setting="general.browser" />
            <AppViewBlock id="boathouse-browser" bare />
            </>
          )}
          {cur === 'models' && (usage
            ? <Usage onBack={() => setUsage(false)} />
            : <><ProvidersSec /><ModelDefaults save={save} /><Spending save={save} onUsage={() => setUsage(true)} /></>)}
          {cur === 'safety' && <SafetyPage save={save} />}
          {cur === 'connections' && (
            <>
            <Apps view="connections" onDetail={setAppOpen} />
            {!appOpen && <><NotifySetup onChanged={() => {}} lead={<PhoneAlertsSwitch save={save} />} />{blocks}</>}
            </>
          )}
          {cur === 'voice' && <><Placed title="Voice" place="voice" split /><Placed title="Permissions this Mac needs" place="voice-permissions" /></>}
          {cur === 'advanced' && (
            <>
            <Sec title="Time and models"><TimezoneSection save={save} /><ModelsAdvanced save={save} /></Sec>
            <Sec title="Work"><ResumeSetting /><Webhooks save={save} /><DashboardStyle save={save} /></Sec>
            <Placed title="Voice" place="voice-more" />
            {blocks}
            <Sec title="Setup">
              <SettingRow setting="general.setup" label="Setup" desc="Walk through connecting a model, importing your browser and meeting your first Bot again.">
                <button className="btn" onClick={() => void api.resetOnboarding().then(() => emit('open-onboarding')).catch(notifyError)}>Run setup again</button>
              </SettingRow>
              <LocalSwitch setting="general.dev-mode" label={PLAIN.devLabel} hint={PLAIN.devHint} checked={devMode} set={setDevMode} />
            </Sec>
            </>
          )}
          {cur === 'advanced/tuning' && <><ContextPage save={save} /><SystemPromptView /><LimitsPage save={save} /><ApprovalTuning save={save} /><DevCaps /><MemoryTuning /></>}
          {cur === 'advanced/engines' && <>{!engineOpen && <EnginesPage />}<Apps view="engines" onDetail={setEngineOpen} />{!engineOpen && <><Sec title="Models"><FallbackModel save={save} /></Sec><ModelEngines save={save} /><Placed title="Voice engines" place="voice-advanced" /><Sec title="Setup"><SetupChecklist setting="health.checklist" /></Sec>{blocks}</>}</>}
          {cur === 'advanced/server' && (
            <>
            <Sec title="Server"><ServerSection setting="health.server" /></Sec>
            {blocks}
            <LoopLog /><HealthPage save={save} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function Appearance({ save }: { save: Save }) {
  const { settings } = useApp()
  // Painted from the theme data, never var(--accent): that mirrors whatever is picked and made the default swatch unidentifiable.
  const def = themeById(themeAttrs(settings.theme).id)
  const swatch = (a: SettingsT['accent']): string => a === 'default' ? def.t.accent : ACCENTS[a as keyof typeof ACCENTS][def.base === 'dark' ? 'd' : 'l'][0]
  return (
    <Sec title="Look and feel">
      <SettingRow setting="appearance.theme" label="Theme">
        <Segmented<string> label="Theme" value={settings.theme === 'light' ? 'light' : 'dark'} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={(v) => void save({ theme: v as SettingsT['theme'] })} />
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
            <option value="system">Default (Inter)</option>
            <option value="inter">System font</option>
            <option value="serif">Serif</option>
            <option value="mono">Monospace</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="appearance.text-size" label="Text size">
        <Segmented<string> label="Text size" value={settings.density ?? 'default'} options={[{ value: 'compact', label: 'Small' }, { value: 'default', label: 'Default' }, { value: 'comfortable', label: 'Large' }]} onChange={(v) => void save({ density: v as SettingsT['density'] })} />
      </SettingRow>
      <SettingRow setting="appearance.doc-diffs" label="Show Bot edits in documents" desc="See what a Bot changed, step through and undo.">
        <Switch checked={settings.docDiffs !== false} label="Show Bot edits in documents" onChange={(v) => void save({ docDiffs: v })} />
      </SettingRow>
      <SettingRow setting="models.activity" label="Show what the Bot is doing" desc="A short status line while a Bot works.">
        <Switch checked={settings.activity.enabled} label="Show what the Bot is doing" onChange={(v) => void save({ activity: { ...settings.activity, enabled: v } })} />
      </SettingRow>
    </Sec>
  )
}

/** The Appearance rows that sit under the page's "More" group. */
function AppearanceMore({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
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
          <select id={id} value={settings.messageBubbles ?? 'on'} onChange={(e) => save({ messageBubbles: e.target.value as SettingsT['messageBubbles'] })}>
            <option value="auto">Auto</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>
        )}
      </SettingRow>
    </>
  )
}

function StylePrompt({ save }: { save: Save }) {
  const { settings } = useApp()
  const [draft, setDraft] = useState(settings.dashboardStylePrompt ?? '')
  return (
    <SettingRow setting="appearance.style-prompt" label="Describe your style" block>
      {(id) => <textarea id={id} rows={6} maxLength={8000} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== (settings.dashboardStylePrompt ?? '')) void save({ dashboardStylePrompt: draft }) }} />}
    </SettingRow>
  )
}

function Webhooks({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="health.webhooks" label="Let other apps start routines" desc="Lets a routine be started by a web link (webhook).">
      <Switch checked={settings.allowWebhooks !== false} label="Let other apps start routines" onChange={(v) => void save({ allowWebhooks: v })} />
    </SettingRow>
  )
}

/** The on/off switch at the head of the Phone alerts card (the ntfy setup is the rest of the card). */
function PhoneAlertsSwitch({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="general.notifications" label="Notifications" desc={PLAIN.notifyHint}>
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
      <Sec title="Loop log" setting="loop.log">
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        <div><button className="btn sm" onClick={load}>Refresh</button></div>
        <pre className="pane-instructions">{lines?.length ? lines.join('\n') : lines ? 'Empty' : ''}</pre>
      </Sec>
      <Sec title="Recent errors" setting="loop.errors">
        {errors ? <RecentErrors rows={errors} /> : null}
      </Sec>
    </>
  )
}

/** Advanced: the style of the pages a Bot builds. */
function DashboardStyle({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <SettingRow setting="appearance.dashboard-style" label="Style of pages a Bot builds">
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
    </>
  )
}
