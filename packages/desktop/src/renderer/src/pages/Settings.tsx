import {
  AUTONOMY_LEVELS, AUTO_REVIEW_LIMITS, DANGER_IDS, DANGER_LABELS, DEFAULT_ASSISTANT, MODES, SURFACES, SURFACE_TITLES, toolAction, toolLabel,
  ACCENTS, THEMES, autonomyPatch, themeById, type Autonomy, type DangerId, type Mode, type PermissionLevel, type Settings as SettingsT, type Surface,
} from '@boathouse/protocol'
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type FC, type KeyboardEvent, type ReactNode } from 'react'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { emit } from '../lib/bus'
import { themeAttrs, themeVars } from '../lib/appearance'
import { formatRelative, formatUsd } from '../lib/format'
import { validateNewRule } from '../lib/rules'
import { askConfirm, Banner, Combobox, EmptyState, Switch, useNow } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { Splitter, usePane } from '../components/Splitter'
import { ADVANCED_PAGES, AUTONOMY, SETTINGS_PAGES, currentSettingsPage, displayedAutonomy, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { openAppNext } from '../lib/tour'
import { PLAIN } from '../lib/plain'
import { shownError } from '../lib/visibility'
import { Activity } from './Activity'
import { ErrorBanner, MoreSec, Sec, type Save, type SettingsBlock } from './common'
import { SettingRow, rowShown } from './settingRow'
import { BotOverrides, LimitsPage, ModelDefaults, ModelsMore, ProvidersSec, ServerSection } from './SettingsAdvanced'
import { EnginesPage } from './SettingsEngines'
import { AppViewBlock } from '../components/apps/AppViewBlock'
import { BriefingsView } from '../plugins/briefings/BriefingsView'
import { NotifySetup } from '../components/apps/NotifySetup'
import { ContextPage } from './SettingsContext'
import { SystemPromptView } from '../components/SystemPromptView'
import { Placed } from '../components/PluginSurfaces'
import { Apps } from './Apps'
import { Usage } from './Usage'
import { pending, setAutoResume, useRecovery, type AutoResume } from '../lib/recovery'
import { RecentErrors } from './RecentErrors'
import { HealthPage, NeedsAttention } from './Health'
import { SetupChecklist } from '../components/SetupChecklist'

// One vocabulary with the autonomy picker (lib/nav.ts AUTONOMY).
const MODE_LABEL = Object.fromEntries(AUTONOMY.map((m) => [m.id, m.label])) as Record<Mode, string>
const LOCAL_LABEL: Record<PermissionLevel, string> = { ask: 'Ask every time', always: 'Always allow', never: 'Never' }

// plugins/<id>/settings.tsx exports `settingsPages`: blocks that join a core page. No edit here to add a plugin's.
const BLOCKS: SettingsBlock[] = Object.values(import.meta.glob<{ settingsPages: Record<string, SettingsBlock> }>('../plugins/*/settings.tsx', { eager: true })).flatMap((m) => Object.values(m.settingsPages))

/** Core owns the page list, labels and order; plugins only add blocks to a page. */
const CORE_PAGES: Record<SettingsPage, { label: string; icon: IconName }> = {
  general: { label: 'General', icon: 'settings' },
  appearance: { label: 'Appearance', icon: 'image' },
  models: { label: 'Models', icon: 'sparkle' },
  bots: { label: 'Bots', icon: 'user' },
  voice: { label: 'Voice', icon: 'mic' },
  memory: { label: 'Memory', icon: 'brain' },
  connections: { label: 'Connections', icon: 'apps' },
  notifications: { label: 'Notifications', icon: 'bell' },
  privacy: { label: 'Privacy & Approvals', icon: 'lock' },
  usage: { label: 'Usage', icon: 'usage' },
  'advanced/context': { label: 'Context', icon: 'brain' },
  'advanced/loop': { label: 'Agent loop', icon: 'activity' },
  'advanced/computer': { label: 'Computer', icon: 'terminal' },
  'advanced/engines': { label: 'Engines & plugins', icon: 'tool' },
  'advanced/voice': { label: 'Voice engines', icon: 'mic' },
  'advanced/server': { label: 'Server', icon: 'globe' },
  'advanced/logs': { label: 'Logs', icon: 'file' },
}

// nav.ts SETTINGS_PAGES owns tab order.
const PAGES: { id: SettingsPage; label: string; icon: IconName }[] = SETTINGS_PAGES.map((id) => ({ id, ...CORE_PAGES[id] }))

/** The plugin blocks that join `page`, after the page's own sections. */
function PluginBlocks({ page, save, devMode }: { page: SettingsPage; save: Save; devMode: boolean }) {
  return <>{BLOCKS.filter((b) => b.page === page).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((b, i) => <b.Page key={i} save={save} devMode={devMode} />)}</>
}

/** Briefings has no Apps card and so no plugin row; Notifications mounts its view directly, marked like the other hosted app views. */
const BRIEFINGS = 'briefings'

const NAV_MAX = () => 320

export function Settings() {
  const nav = usePane('boathouse.settingsNavWidth', 200, 150, NAV_MAX)
  const { settings, patchSettings, devMode, setDevMode, page, setPage } = useApp()
  const interrupted = pending(useRecovery().items).length
  const [err, setErr] = useState<string | null>(null)
  const [appOpen, setAppOpen] = useState(false)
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
  const tab = (p: (typeof PAGES)[number]) => {
    return (
      <button key={p.id} role="tab" aria-label={p.label} aria-selected={p.id === cur} tabIndex={p.id === cur ? 0 : -1} onClick={() => setPage(p.id)}>
        <Icon name={p.icon} size={15} />
        <span className="grow">{p.label}</span>
        {p.id === 'bots' && interrupted > 0 && <span className="badge warn" role="img" aria-label={`${interrupted} interrupted`}>{interrupted}</span>}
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
              <TimezoneSection save={save} />
              <ResumeSetting />
            </Sec>
            <Sec title="Setup">
              <SetupChecklist setting="health.checklist" />
              <SettingRow setting="general.setup" label="Setup" desc="Walk through sign-in, apps, permissions and your first Bot again.">
                <button className="btn" onClick={() => void api.resetOnboarding().then(() => emit('open-onboarding')).catch(notifyError)}>Set up again</button>
              </SettingRow>
            </Sec>
            {!devMode && <NeedsAttention />}
            <Sec title="Dev mode">
              <LocalSwitch setting="general.dev-mode" label={PLAIN.devLabel} hint={PLAIN.devHint} checked={devMode} set={setDevMode} />
            </Sec>
            </>
          )}
          {cur === 'appearance' && <><Appearance save={save} /><Placed title="Notch" place="notch" /><Placed title="Avatar" place="appearance" /><MoreSec><AppearanceMore save={save} /></MoreSec></>}
          {cur === 'models' && <><ProvidersSec /><ModelDefaults save={save} /><MoreSec><ModelsMore save={save} /></MoreSec></>}
          {cur === 'bots' && <><BotOverrides />{blocks}</>}
          {cur === 'voice' && <Placed title="Voice" place="voice" morePlace="voice-more" split />}
          {cur === 'usage' && <Usage />}
          {cur === 'memory' && blocks}
          {cur === 'connections' && <><Apps onDetail={setAppOpen} />{!appOpen && blocks}</>}
          {cur === 'notifications' && (
            <>
            <NotifySetup setting="apps.notify" onChanged={() => {}} lead={<PhoneAlertsSwitch save={save} />} />
            <BriefingsView setting={`apps.view.${BRIEFINGS}`} />
            {blocks}
            </>
          )}
          {cur === 'privacy' && <PrivacyPage save={save} devMode={devMode} />}
          {cur === 'advanced/context' && <><ContextPage save={save} /><SystemPromptView /></>}
          {cur === 'advanced/loop' && <LimitsPage save={save} />}
          {cur === 'advanced/computer' && blocks}
          {cur === 'advanced/engines' && <EnginesPage />}
          {cur === 'advanced/voice' && <Placed title="Voice engines" place="voice-advanced" />}
          {cur === 'advanced/server' && <Sec title="Server"><ServerSection setting="health.server" /></Sec>}
          {cur === 'advanced/logs' && <><LoopLog /><HealthPage save={save} /></>}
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
            <option value="system">Default (Inter)</option>
            <option value="inter">System font</option>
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
      <SettingRow setting="appearance.doc-diffs" label="Show Bot edits in documents" desc="See what a Bot changed, step through and undo.">
        <Switch checked={settings.docDiffs !== false} label="Show Bot edits in documents" onChange={(v) => void save({ docDiffs: v })} />
      </SettingRow>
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
          <select id={id} value={settings.messageBubbles ?? 'off'} onChange={(e) => save({ messageBubbles: e.target.value as SettingsT['messageBubbles'] })}>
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
      <SettingRow setting="health.local-exec" label="Commands on this Mac" desc="Whether a Bot may run commands on this Mac.">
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
  balanced: { label: 'Balanced', desc: 'A second check runs on writes and sends.' },
  careful: { label: 'Ask me first', desc: 'Asks before every write.' },
}

function goto(target: string, app?: string) {
  if (app) { openAppNext(app); emit('apps:open') }
  emit('navigate', target === 'connections' ? 'settings:connections' : target)
}

/** Privacy & Approvals: how much the Bot does on its own, what it must ask about, the kill switch, your data, and the activity log. Power switches fold under More. */
function PrivacyPage({ save, devMode }: { save: Save; devMode: boolean }) {
  const { settings, agents, select } = useApp()
  const waitingBots = agents.filter((b) => b.status === 'waiting')
  const waiting = waitingBots.length
  const shown = displayedAutonomy(settings)
  const a = settings.assistant ?? DEFAULT_ASSISTANT
  const link = (label: string, run: () => void) => <button type="button" className="btn sm" onClick={run}>{label}</button>
  return (
    <>
      <Sec title="Autonomy">
        <SettingRow setting="autonomy.level" label="How much the Bot does on its own" desc={shown === 'custom' ? 'Some switches under More are set by hand (Set these myself). Pick a level to reset them.' : LEVELS[shown].desc}>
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
      </Sec>
      <Sec title="Needs your OK">
        <SettingRow setting="autonomy.waiting" label="Waiting on you" desc={waiting === 0 ? 'Nothing is waiting.' : `${waiting} ${waiting === 1 ? 'Bot is' : 'Bots are'} waiting for you in ${waiting === 1 ? 'its chat' : 'their chats'}.`}>{waiting > 0 && link('Open the chat', () => select(waitingBots[0]!.id))}</SettingRow>
      </Sec>
      <Sec title="Always ask me before"><DangerList save={save} /></Sec>
      <Sec title="Exceptions">
        <StandingPermissions devMode={devMode} />
        <TrustedDomains save={save} devMode={devMode} />
        <SettingRow setting="autonomy.messages-link" label="Messages allowed recipients" desc="People the Bot may text without asking.">{link('Open Messages', () => goto('connections', 'imessage'))}</SettingRow>
        <SettingRow setting="autonomy.google-link" label="Google accounts" desc="What each account may do, from read-only to sending.">{link('Open Google', () => goto('connections', 'google'))}</SettingRow>
      </Sec>
      <Sec title="Stop and local control">
        <KillSwitch />
        <LocalExecution />
      </Sec>
      <Placed title="Logins" place="logins" setting="general.logins" />
      <AppViewBlock id="backup" />
      <AppViewBlock id="vault" />
      <Activity />
      <MoreSec>
        {/* registry: autonomy.override. Shown in Dev mode OR once already on, so it stays a hand-written check. */}
        {(devMode || settings.autonomyOverride) && (
          <SettingRow setting="autonomy.override" label="Set these myself" desc="Advanced. Off: the level sets the switches below.">
            <Switch checked={!!settings.autonomyOverride} label="Set these myself" onChange={(v) => save({ autonomyOverride: v })} />
          </SettingRow>
        )}
        <DecideRow save={save} />
        <AutoReview save={save} />
        <SkipPermissions />
        <Webhooks save={save} />
        {rowShown('autonomy.mode.host_shell', devMode) && <ApprovalSection save={save} />}
      </MoreSec>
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
      <span className="item-title">Bots that never ask</span>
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
function StandingPermissions({ devMode }: { devMode: boolean }) {
  const { agents } = useApp()
  const rows = agents.flatMap((a) => (a.allowTools ?? []).map((tool) => ({ a, tool })))
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      <p className="hint desc" data-setting="autonomy.standing">Things you told a Bot it can always do. Sending as you still asks.</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {rows.length === 0 && <span className="hint">None yet.</span>}
      {rows.map(({ a, tool }) => (
        <div key={`${a.id}:${tool}`} className="row gap">
          <span className="grow">{a.name}: {devMode ? <code>{tool}</code> : <>{toolAction(tool) ?? toolLabel(tool, {})}</>}</span>
          <button type="button" className="btn sm ghost" aria-label={`Remove ${tool} for ${a.name}`} onClick={() => api.updateAgent(a.id, { allowTools: (a.allowTools ?? []).filter((t) => t !== tool) }).then(() => setErr(null)).catch((e) => setErr(errText(e)))}>Remove</button>
        </div>
      ))}
    </>
  )
}

function TrustedDomains({ save, devMode }: { save: Save; devMode: boolean }) {
  const { settings } = useApp()
  const list = settings.trustedDomains ?? []
  const [draft, setDraft] = useState('')
  const add = () => { if (draft.trim()) { void save({ trustedDomains: [...list, draft.trim()] }); setDraft('') } }
  return (
    <>
      <p className="hint desc" data-setting="autonomy.trusted-domains">Sites your Bot may open without asking. Add an address like github.com.{devMode && " Chrome matches each entry's exact host; web fetch and search also cover its subdomains."}</p>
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
      <p className="hint">Per-action approvals: how each kind of action is handled, with per-tool choices under Connections.{!settings.autonomyOverride && ' Your autonomy level sets these; the danger list and rules below still apply.'}</p>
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

/** "Let the Bot decide": auto-approves tool calls except the ones checked under Always ask me before. */
function DecideRow({ save }: { save: Save }) {
  const { settings } = useApp()
  const a = settings.assistant ?? DEFAULT_ASSISTANT
  return (
    <SettingRow setting="autonomy.decide" label="Let the Bot decide" desc={settings.autonomyOverride ? 'The Bot approves low-risk steps itself.' : 'Set by the level above.'}>
      <Switch disabled={!settings.autonomyOverride} checked={a.decide} label="Let the Bot decide" onChange={(v) => save({ assistant: { ...a, decide: v } })} />
    </SettingRow>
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
      {DANGER_IDS.map((id, i) => (
        <label key={id} className="check" data-setting={i === 0 ? 'autonomy.danger' : undefined}><input type="checkbox" checked={a.danger.includes(id)} onChange={() => toggle(id)} /> {DANGER_LABELS[id]}</label>
      ))}
    </>
  )
}

function AutoReview({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <SettingRow setting="autonomy.auto-review" label="Double-check risky actions" desc={settings.autonomyOverride ? 'A second model checks risky actions before they run.' : 'Set by the level above.'}>
        <Switch
          disabled={!settings.autonomyOverride}
          checked={settings.autoReview.isEnabled} label="Double-check risky actions"
          onChange={(v) => save({ autoReview: { ...settings.autoReview, isEnabled: v } })}
        />
      </SettingRow>
      <RuleList
        setting="autonomy.allow-rules"
        title="Always allow"
        rules={settings.autoReview.allowInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, allowInstructions: r } })}
      />
      <RuleList
        setting="autonomy.block-rules"
        title="Never allow"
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
      <span className="hint">Write a rule in plain words, one per line.</span>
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
    <SettingRow setting="autonomy.resume" label="Unfinished work" desc="What to do with work that was cut off when Boathouse reopens.">
      {(id) => (
        <>
          <select id={id} aria-label="Unfinished work" value={autoResume} onChange={(e) => { setErr(null); setAutoResume(e.target.value as AutoResume).catch((x) => setErr(errText(x))) }}>
            <option value="ask">Ask me</option>
            <option value="auto">Automatically</option>
          </select>
          {err && <span className="error-text"> {err}</span>}
        </>
      )}
    </SettingRow>
  )
}
