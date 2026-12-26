import {
  DEFAULT_SETTINGS, customThemeDefs, isThemePair, SETTINGS_PAGE_LABELS, THEMES, THEME_PAIRS, defaultsDiff, resetPatch, themeById, type Settings as SettingsT,
} from '@boathouse/protocol'
import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { emit } from '../lib/bus'
import { Banner, Combobox, Dialog, Segmented, Select, Switch, Button, askConfirm } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { ADVANCED_PAGES, SETTINGS_GROUPS, SETTINGS_PAGES, currentSettingsPage, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { PLAIN } from '../lib/plain'
import { shownError } from '../lib/visibility'
import { isManaged, useManaged } from '../lib/managed'
import { ErrorBanner, MoreBlocks, MoreRows, Sec, type Save, type SettingsBlock } from './common'
import { QuietHoursRow } from './QuietHoursRow'
import { isMac } from '../components/ShortcutList'
import { SettingRow } from './settingRow'
import { ScreenReaderSection } from './SettingsDisplay'
import { HiddenSkills } from '../components/HiddenSkills'
import { LimitsPage, LocalModels, ModelDefaults, ModelEngines, ModelsAdvanced, ProvidersSec, BackendsSection } from './SettingsAdvanced'
import { CapabilityEngines, EnginesPage } from './SettingsEngines'
import { AppViewBlock } from '../components/apps/AppViewBlock'
import { NotifySetup } from '../components/apps/NotifySetup'
import { ContextPage } from './SettingsContext'
import { SystemPromptView } from '../components/SystemPromptView'
import { Placed } from '../components/PluginSurfaces'
import { CodingAgents } from '../components/CodingAgents'
import { Apps } from './Apps'
import { IntegrationsPage } from './Integrations'
import { DevCaps, Usage } from './Usage'
import { Spending, UsageToday } from './SettingsSpending'
import { ApprovalTuning, ResumeSetting, ServiceSetting, SafetyPage } from './SettingsSafety'
import { GetStarted } from './SettingsGetStarted'
import { SettingsSearch } from './SettingsSearch'
import { AppearancePage } from '../components/appearance/AppearancePage'
import { ShortcutsPage } from './SettingsShortcuts'
import { AboutPage } from './SettingsAbout'
import { LabsPage } from './SettingsLabs'
import { CliUpdates } from './SettingsCliUpdates'
import { RecentErrors } from './RecentErrors'
import { UpdateReady } from './UpdateReady'
import { HealthPage } from './Health'
import { DiagnosticsPage } from './Diagnostics'
import { SetupChecklist } from '../components/SetupChecklist'
import { MemoryTuning } from '../plugins/memory/SettingsMemory'
import { useViewActive } from '../components/KeepAlive'
import { SnapShotsPage } from './SettingsSnapShots'
import { ArchivedSessions } from '../plugins/claude-code/ArchivedSessions'
import { t } from '../../../shared/i18n'
import { localZone } from '../lib/timeFormat'

// plugins/<id>/settings.tsx exports `settingsPages`: blocks that join a core page. No edit here to add a plugin's.
const BLOCKS: SettingsBlock[] = Object.values(import.meta.glob<{ settingsPages: Record<string, SettingsBlock> }>('../plugins/*/settings.tsx', { eager: true })).flatMap((m) => Object.values(m.settingsPages))

/** Core owns the page list, labels and order; plugins only add blocks to a page. */
const ICONS: Record<SettingsPage, IconName> = {
  general: 'settings', appearance: 'pick', chat: 'chat', browser: 'globe', backends: 'laptop', models: 'sparkle', tools: 'plug', safety: 'lock', connections: 'apps', integrations: 'cube', shortcuts: 'key', voice: 'mic', snapshots: 'image', archive: 'folder', advanced: 'tool', labs: 'asterisk', about: 'info',
  'advanced/tuning': 'activity', 'advanced/engines': 'terminal', 'advanced/server': 'globe',
}
const CORE_PAGES = Object.fromEntries(SETTINGS_PAGES.map((id) => [id, { label: SETTINGS_PAGE_LABELS[id], icon: ICONS[id] }])) as Record<SettingsPage, { label: string; icon: IconName }>

// nav.ts SETTINGS_PAGES owns tab order.
const PAGES: { id: SettingsPage; label: string; icon: IconName }[] = SETTINGS_PAGES.map((id) => ({ id, ...CORE_PAGES[id] }))

/** The plugin blocks that join `page`, after the page's own sections. */
function PluginBlocks({ page, save, devMode }: { page: SettingsPage; save: Save; devMode: boolean }) {
  const all = BLOCKS.filter((b) => b.page === page).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const show = (list: SettingsBlock[]) => list.map((b) => <b.Page key={all.indexOf(b)} save={save} devMode={devMode} />)
  const more = all.filter((b) => b.more)
  return <>{show(all.filter((b) => !b.more))}{more.length > 0 && <MoreBlocks>{show(more)}</MoreBlocks>}</>
}

/** Restore defaults: every row with a known default goes back to it, after a confirm that says how many. Safety rows stay (defaultsDiff `all: false`). */
function RestoreDefaults() {
  const { settings, patchSettings } = useApp()
  const managed = useManaged()
  const rows = defaultsDiff(settings, DEFAULT_SETTINGS, { all: false }).filter((r) => !isManaged(managed, r.key)) // a managed setting cannot be restored
  const restore = async () => {
    const ok = await askConfirm({ title: t('Restore defaults?'), body: `${rows.length} setting${rows.length === 1 ? '' : 's'} will go back to ${rows.length === 1 ? 'its' : 'their'} default: ${rows.slice(0, 6).map((x) => x.label).join(', ')}${rows.length > 6 ? ` and ${rows.length - 6} more` : ''}. Safety and approval settings are not changed.`, confirmLabel: t('Restore defaults'), danger: true })
    if (ok) patchSettings(resetPatch(rows, settings, DEFAULT_SETTINGS) as never).catch(notifyError)
  }
  return <Button size="sm" variant="ghost" icon="undo" disabled={rows.length === 0} onClick={() => void restore()}>{t('Restore defaults')}</Button>
}

export function Settings() {
  const { settings, patchSettings, devMode, page, setPage, setView, setEditor } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [appOpen, setAppOpen] = useState(false)
  const [usage, setUsage] = useState(false)
  const [engineOpen, setEngineOpen] = useState(false)
  const allowed = visibleSettingsPages(devMode)
  const pages = PAGES.filter((p) => allowed.includes(p.id))
  const managed = useManaged()
  const cur = currentSettingsPage(page, pages.map((p) => p.id))

  // Keyboard users start inside Settings, on the current page's nav item. Esc (in the Dialog) closes it; a field, menu or dialog that wants Esc keeps it.
  useEffect(() => { document.querySelector<HTMLElement>('.set-nav [role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }) }, [])

  /** Autosave: every change is sent as it is made (context applies it immediately); on failure show the error. patchSettings re-reads the server's settings when a write fails, so the page shows what was saved. No write-back of the old values: a reply lost to a reload or a dropped connection may mean the write did land, and the write-back would revert it. */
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
    <button key={p.id} role="tab" id={`set-tab-${p.id}`} aria-controls="set-panel" aria-label={t(p.label)} aria-selected={p.id === cur} tabIndex={p.id === cur ? 0 : -1} onClick={() => setPage(p.id)}>
      <Icon name={p.icon} size={15} />
      <span className="grow">{t(p.label)}</span>
    </button>
  )
  const groups = SETTINGS_GROUPS.map((g) => ({ ...g, tabs: g.pages.map((id) => pages.find((p) => p.id === id)).filter((p): p is (typeof PAGES)[number] => !!p) })).filter((g) => g.tabs.length > 0)

  return (
    <Dialog bare label={t('Settings')} onClose={() => setView('chat')} escapeKeepsFields className="settings-modal" scrimClassName="settings-scrim">
    <div className="settings">
      <div className="set-nav-wrap">
        <SettingsSearch />
        <div className={devMode ? 'set-nav' : 'set-nav plain'} role="tablist" aria-orientation="vertical" aria-label={t('Settings pages')} onKeyDown={arrows}>
          {groups.map((g) => (
            <div key={g.label} className="set-group-box" role="presentation">
              <div className={g.heading ? 'set-group' : 'set-group sr-only'} role="presentation">{t(g.label)}</div>
              {g.tabs.map(tab)}
            </div>
          ))}
        </div>
      </div>
      <div className="settings-main">
        <header className="set-header">
          <nav aria-label={t('Breadcrumb')} className="set-crumb"><span>{t('Settings')}</span><Icon name="chevron" size={11} /><span aria-current="page">{t(CORE_PAGES[cur].label)}</span></nav>
          <span className="grow" />
          <RestoreDefaults />
          <Button variant="ghost" size="sm" icon="x" aria-label={t('Close settings')} tip={t('Close settings')} onClick={() => setView('chat')} />
        </header>
      <div className="settings-body">
        <div className="settings-page" id="set-panel" role="tabpanel" aria-labelledby={`set-tab-${cur}`}>
          <h1 className="sr-only">{t(CORE_PAGES[cur].label)}</h1>
          <select className="set-select" aria-label={t('Settings page')} value={cur} onChange={(e) => setPage(e.target.value as SettingsPage)}>
            {groups.map((g) => <optgroup key={g.label} label={t(g.label)}>{g.tabs.map((p) => <option key={p.id} value={p.id}>{t(p.label)}</option>)}</optgroup>)}
          </select>
          {managed.managed && <Banner kind="info" data-testid="managed-notice">{managed.organization ? `${t('Some settings are managed by your organization and cannot be changed here.')} (${managed.organization})` : t('Some settings are managed by your organization and cannot be changed here.')}</Banner>}
          {err && <Banner kind="error" onDismiss={() => setErr(null)}>{shownError(err, devMode)}</Banner>}
          <UpdateReady />
          {cur === 'general' && (
            <>
            <GetStarted />
            <NotifySetup onChanged={() => {}} lead={<><PhoneAlertsSwitch save={save} /><QuietHoursRow /></>} />
            <Sec title={t('Bots')}>
              <SettingRow setting="general.new-bot" label={t('New Bot')} desc={t('With its own name, model and permissions.')}>
                <Button icon="plus" onClick={() => setEditor({})}>{t('New Bot')}</Button>
              </SettingRow>
            </Sec>
            <Sec title={t('Time and work')}><TimezoneSection save={save} /><PowerSection save={save} /></Sec>
            <Sec title={t('Confirmations')}>
              <SettingRow setting="general.confirm-delete" label={t('Confirm before deleting')} desc={t('Ask before a Bot or crew is deleted.')}>
                <Switch checked={settings.confirmDelete !== false} label={t('Confirm before deleting')} onChange={(v) => void save({ confirmDelete: v })} />
              </SettingRow>
              <SettingRow setting="general.confirm-unpin" label={t('Confirm before unpinning')} desc={t('Ask before something pinned is unpinned.')}>
                <Switch checked={settings.confirmUnpin === true} label={t('Confirm before unpinning')} onChange={(v) => void save({ confirmUnpin: v })} />
              </SettingRow>
              <SettingRow setting="general.confirm-archive" label={t('Confirm before archiving')} desc={t('Ask before a coding session is archived.')}>
                <Switch checked={settings.confirmArchive === true} label={t('Confirm before archiving')} onChange={(v) => void save({ confirmArchive: v })} />
              </SettingRow>
            </Sec>
            </>
          )}
          {cur === 'browser' && (
            <>
            <Placed title={t('Browser')} place="browser" setting="general.browser" />
            <div data-setting="general.bot-browser" className="set-anchor"><AppViewBlock id="boathouse-browser" bare /></div>
            </>
          )}
          {cur === 'appearance' && <AppearancePage save={save} />}
          {cur === 'chat' && <ChatSettings save={save} />}
          {cur === 'labs' && <LabsPage />}
          {cur === 'snapshots' && <SnapShotsPage />}
          {cur === 'archive' && <ArchivedSessions />}
          {cur === 'about' && <AboutPage />}
          {cur === 'models' && (usage
            ? <Usage onBack={() => setUsage(false)} />
            : <><UsageToday onUsage={() => setUsage(true)} /><ModelDefaults save={save} /><ProvidersSec /><LocalModels /><CodingAgents /><CliUpdates /><Spending save={save} /></>)}
          {cur === 'backends' && <BackendsSection setting="health.server" />}
          {cur === 'tools' && blocks}
          {cur === 'voice' && blocks}
          {cur === 'safety' && <SafetyPage save={save} />}
          {cur === 'connections' && (
            <>
            <Apps view="connections" onDetail={setAppOpen} />
            {!appOpen && blocks}
            </>
          )}
          {cur === 'integrations' && <IntegrationsPage />}
          {cur === 'shortcuts' && <ShortcutsPage />}
          {cur === 'advanced' && (
            <>
            <Sec title={t('Models')}><ModelsAdvanced save={save} /></Sec>
            <Sec title={t('Work')}><Webhooks save={save}><DashboardStyle save={save} /></Webhooks></Sec>
            <CapabilityEngines />
            <Sec title={t('Setup')}><SetupChecklist setting="health.checklist" /></Sec>
            {blocks}
            </>
          )}
          {cur === 'advanced/tuning' && <><ContextPage save={save} /><SystemPromptView /><LimitsPage save={save} /><DevCaps /><MemoryTuning /></>}
          {cur === 'advanced/engines' && <>{!engineOpen && <EnginesPage />}<Apps view="engines" onDetail={setEngineOpen} />{!engineOpen && <><ModelEngines save={save} />{blocks}</>}</>}
          {cur === 'advanced/server' && (
            <>
            {blocks}
            <LoopLog /><HealthPage save={save} /><DiagnosticsPage save={save} />
            </>
          )}
        </div>
      </div>
      </div>
    </div>
    </Dialog>
  )
}

/** Settings > Chat: what the chat transcripts show. */
function ChatSettings({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
    <Sec title={t('Bot chats')}>
      <SettingRow setting="appearance.bot-tool-calls" label={t('Show tool calls')} desc={t('Off keeps just messages, files and approvals.')}>
        <Switch checked={settings.showBotToolCalls === true} label={t('Show tool calls in Bot chats')} onChange={(v) => void save({ showBotToolCalls: v })} />
      </SettingRow>
    </Sec>
    <Sec title={t('Bot replies')}>
      <SettingRow setting="chat.tool-call-filter" label={t('Tool calls to keep')} desc={t('Zen keeps your messages and the last reply. Approvals, questions and errors always show.')}>
        <Segmented<string> label={t('Tool calls to keep')} value={settings.toolCallFilter ?? 'all'} options={[{ value: 'all', label: t('All') }, { value: 'failures', label: t('Failures only') }, { value: 'zen', label: t('Zen') }]} onChange={(v) => void save({ toolCallFilter: v as SettingsT['toolCallFilter'] })} />
      </SettingRow>
      <SettingRow setting="chat.response-streaming" label={t('Response streaming')} desc={t('When a reply appears while it is being written.')}>
        <Segmented<string> label={t('Response streaming')} value={settings.responseStreaming ?? 'full'} options={[{ value: 'full', label: t('Wait for full reply') }, { value: 'paragraph', label: t('Finished paragraphs') }]} onChange={(v) => void save({ responseStreaming: v as SettingsT['responseStreaming'] })} />
      </SettingRow>
    </Sec>
    <ScreenReaderSection save={save} />
    <Sec title={t('Composer')}>
      <SettingRow setting="chat.composer-controls" label={t('Message box')} desc={t('Simple tucks mode, model and context into the + menu.')}>
        <Segmented<string> label={t('Message box')} value={settings.composerControls ?? 'simple'} options={[{ value: 'simple', label: t('Simple') }, { value: 'full', label: t('Full') }]} onChange={(v) => void save({ composerControls: v as SettingsT['composerControls'] })} />
      </SettingRow>
      <SettingRow setting="chat.send-shortcut" label={t('Send shortcut')} desc={t('Shift+Enter always adds a new line.')}>
        <Segmented<string> label={t('Send shortcut')} value={settings.sendShortcut ?? 'enter'} options={[{ value: 'enter', label: t('Enter') }, { value: 'modMultiline', label: t('⌘/Ctrl+Enter for multi-line') }, { value: 'mod', label: t('Always ⌘/Ctrl+Enter') }]} onChange={(v) => void save({ sendShortcut: v as SettingsT['sendShortcut'] })} />
      </SettingRow>
      <SettingRow setting="chat.follow-up" label={t('Follow-ups while a reply runs')} desc={t('Steer joins the running reply; Queue waits for it.')}>
        <Segmented<string> label={t('Follow-ups while a reply runs')} value={settings.followUpDefault ?? 'steer'} options={[{ value: 'steer', label: t('Steer') }, { value: 'queue', label: t('Queue') }]} onChange={(v) => void save({ followUpDefault: v as SettingsT['followUpDefault'] })} />
      </SettingRow>
      <MoreRows>
      <SettingRow setting="chat.subagent-click" label={t('Subagents and side chats')} desc={t('Where they open. ⌘/Ctrl-click does the other.')}>
        <Segmented<string> label={t('Subagents and side chats')} value={settings.subagentClick ?? 'tab'} options={[{ value: 'tab', label: t('Side panel') }, { value: 'main', label: t('Main view') }]} onChange={(v) => void save({ subagentClick: v as SettingsT['subagentClick'] })} />
      </SettingRow>
      <SettingRow setting="chat.resize-images" label={t('Resize images')} desc={t('Shrink attached images to 2000 px.')}>
        <Switch checked={settings.resizeImages !== false} label={t('Resize images')} onChange={(v) => void save({ resizeImages: v })} />
      </SettingRow>
      <SettingRow setting="chat.slash-skills" label={t('Skills in the slash menu')} desc={t('Type / to see the Bot\'s skills.')}>
        <Switch checked={settings.slashSkills !== false} label={t('Skills in the slash menu')} onChange={(v) => void save({ slashSkills: v })} />
      </SettingRow>
      <SettingRow setting="chat.hidden-skills" label={t('Hidden skills')} desc={t('Kept out of menus and hidden from Bots.')}>
        <HiddenSkills hidden={settings.disabledSkills ?? []} save={(next) => void save({ disabledSkills: next })} />
      </SettingRow>
      <SettingRow setting="chat.open-last-message" label={t('Open chats at your last message')} desc={t('Instead of at the newest reply.')}>
        <Switch checked={settings.openAtLastMessage === true} label={t('Open chats at your last message')} onChange={(v) => void save({ openAtLastMessage: v })} />
      </SettingRow>
      <SettingRow setting="chat.rich-composer" label={t('Rich text composer')} desc={t('Show Markdown formatting as you type.')}>
        <Switch checked={settings.richComposer === true} label={t('Rich text composer')} onChange={(v) => void save({ richComposer: v })} />
      </SettingRow>
      <SettingRow setting="chat.large-paste" label={t('Attach large pastes')} desc={t('Long pastes become a text file. ⌘/Ctrl+Shift+V pastes inline.')}>
        <Switch checked={settings.largePasteAttach !== false} label={t('Attach large pastes')} onChange={(v) => void save({ largePasteAttach: v })} />
      </SettingRow>
      <SettingRow setting="chat.secret-paste" label={t('Protect pasted API keys')} desc={t('Saves them to the vault instead of sending them.')}>
        <Switch checked={settings.secretPasteGuard !== false} label={t('Protect pasted API keys')} onChange={(v) => void save({ secretPasteGuard: v })} />
      </SettingRow>
      </MoreRows>
    </Sec>
    <Sec title={t('Coding sessions')}>
      <SettingRow setting="appearance.code-tool-calls" label={t('Show tool calls')} desc={t('Commands and edits a coding session runs.')}>
        <Switch checked={settings.showCodeToolCalls !== false} label={t('Show tool calls in coding sessions')} onChange={(v) => void save({ showCodeToolCalls: v })} />
      </SettingRow>
      <SettingRow setting="appearance.code-theme" label={t('Coding session theme')} desc={t('Give coding sessions their own theme, whatever the rest of the app uses. A pair follows the app between light and dark. Menus and dialogs keep the app theme.')}>
        <Select label={t('Coding session theme')} value={settings.codeTheme && (isThemePair(settings.codeTheme) || themeById(settings.codeTheme).id === settings.codeTheme) ? settings.codeTheme : ''} options={[{ value: '', label: t('Same as the app') }, ...THEME_PAIRS.filter((p) => p.value !== 'pair:default').map((p) => ({ value: p.value, label: t('{v0} (light and dark)', { v0: p.label }) })), ...[...THEMES, ...customThemeDefs()].map((d) => ({ value: d.id, label: d.label }))]} onChange={(v) => void save({ codeTheme: v })} />
      </SettingRow>
    </Sec>
    </>
  )
}

function Webhooks({ save, children }: { save: Save; children: ReactNode }) {
  const { settings } = useApp()
  return (
    <>
    <SettingRow setting="health.webhooks" label={t('Let other apps start routines')} desc={t('By opening a private link.')}>
      <Switch checked={settings.allowWebhooks !== false} label={t('Let other apps start routines')} onChange={(v) => void save({ allowWebhooks: v })} />
    </SettingRow>
    {children}
    <MoreRows>
    <SettingRow setting="health.hold-webhooks" label={t('Replay held webhooks')} desc={t('Runs webhooks your own relay kept while this computer was off. Unverified.')}>
      <Switch checked={settings.holdWebhooks === true} label={t('Replay held webhooks')} onChange={(v) => void save({ holdWebhooks: v })} />
    </SettingRow>
    <SettingRow setting="health.gate-scripts" label={t('Gate scripts on routines')} desc={t('A shell command on this computer can skip a timed run.')}>
      <Switch checked={settings.routineGateScripts === true} label={t('Gate scripts on routines')} onChange={(v) => void save({ routineGateScripts: v })} />
    </SettingRow>
    <SettingRow setting="health.agent-schedules" label={t('Let coding agents schedule tasks')} desc={t('They run later, unattended.')}>
      <Switch checked={settings.agentSchedules === true} label={t('Let coding agents schedule tasks')} onChange={(v) => void save({ agentSchedules: v })} />
    </SettingRow>
    </MoreRows>
    </>
  )
}

/** The on/off switch at the head of the Phone alerts card (the ntfy setup is the rest of the card). */
function PhoneAlertsSwitch({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="general.notifications" label={t('Phone alerts')} desc={PLAIN.notifyHint}>
      <Switch checked={settings.budget.ntfy} label={t('Phone alerts')} onChange={(v) => void save({ budget: { ...settings.budget, ntfy: v } })} />
    </SettingRow>
  )
}

const LOCAL_ZONE = localZone()
const ZONES: string[] = [...new Set([...((Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []), 'UTC', LOCAL_ZONE])].sort()


function PowerSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <SettingRow setting="general.keep-awake" label={t('Keep this Mac awake while work runs')} desc={t('So sleep does not stop a running Bot. A closed lid still sleeps.')}>
        <Switch checked={settings.keepAwake !== false} label={t('Keep this Mac awake while work runs')} onChange={(v) => void save({ keepAwake: v })} />
      </SettingRow>
      <SettingRow setting="general.hold-to-quit" label={t('Warn before quitting')} desc={t('One press of ⌘Q only shows a hint.')}>
        <Switch checked={settings.warnBeforeQuit === true} label={t('Warn before quitting')} onChange={(v) => void save({ warnBeforeQuit: v })} />
      </SettingRow>
      {settings.warnBeforeQuit === true && (
        <SettingRow setting="general.quit-mode" label={t('Quit shortcut')} desc={t('Hold ⌘Q or press it twice.')}>
          <Segmented<string> label={t('Quit shortcut')} value={settings.quitMode ?? 'hold'} options={[{ value: 'hold', label: t('Hold or press twice') }, { value: 'double', label: t('Press twice') }]} onChange={(v) => void save({ quitMode: v as SettingsT['quitMode'] })} />
        </SettingRow>
      )}
      <ResumeSetting /><ServiceSetting />
      <MoreRows>
      <SettingRow setting="general.power-profile" label={t('Power profile')} desc={t('Battery saver pauses background checks on battery.')}>
        <Segmented<string> label={t('Power profile')} value={settings.powerProfile ?? 'balanced'} options={[{ value: 'balanced', label: t('Balanced') }, { value: 'performance', label: t('Performance') }, { value: 'battery', label: t('Battery saver') }]} onChange={(v) => void save({ powerProfile: v as SettingsT['powerProfile'] })} />
      </SettingRow>
      <SettingRow setting="general.pause-locked" label={t('Pause background work when locked')} desc={t('Indexing and checks wait while the screen is locked.')}>
        <Switch checked={settings.pauseWhenLocked !== false} label={t('Pause background work when locked')} onChange={(v) => void save({ pauseWhenLocked: v })} />
      </SettingRow>
      {isMac() && <SettingRow setting="general.pause-low-power" label={t('Pause background work in Low Power Mode')} desc={t('Indexing and checks wait while Low Power Mode is on.')}>
        <Switch checked={settings.pauseWhenLowPower !== false} label={t('Pause background work in Low Power Mode')} onChange={(v) => void save({ pauseWhenLowPower: v })} />
      </SettingRow>}
      <SettingRow setting="general.power-check" label={t('Check power state every')} desc={t('For the two pauses above.')}>
        <Select label={t('Check power state every')} value={String(settings.powerCheckSeconds ?? 60)} options={[{ value: '15', label: t('Every 15 seconds') }, { value: '30', label: t('Every 30 seconds') }, { value: '60', label: t('Every minute (default)') }, { value: '120', label: t('Every 2 minutes') }, { value: '300', label: t('Every 5 minutes') }]} onChange={(v) => void save({ powerCheckSeconds: Number(v) as SettingsT['powerCheckSeconds'] })} />
      </SettingRow>
      <SettingRow setting="general.provider-check" label={t('Check coding engines every')} desc={t('Sign-in, version and models of each coding tool.')}>
        <Select label={t('Check coding engines every')} value={String(settings.providerCheckMinutes ?? 5)} options={[1, 2, 5, 10, 30].map((m) => ({ value: String(m), label: m === 1 ? t('Every minute') : m === 5 ? t('Every 5 minutes (default)') : t('Every {v0} minutes', { v0: m }) }))} onChange={(v) => void save({ providerCheckMinutes: Number(v) as SettingsT['providerCheckMinutes'] })} />
      </SettingRow>
      </MoreRows>
    </>
  )
}

function TimezoneSection({ save }: { save: Save }) {
  const { settings, instance } = useApp()
  const AUTO_ZONE = `Auto (${instance?.name ?? 'the server'})` // follows the server's own zone
  return (
    <SettingRow setting="general.timezone" label={t('Timezone')}>
      {(id) => (
        <Combobox id={id} label={t('Timezone')} value={settings.timezone || AUTO_ZONE} options={[AUTO_ZONE, ...ZONES]} onChange={(v) => save({ timezone: v === AUTO_ZONE ? '' : v })} />
      )}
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
  const viewActive = useViewActive()
  useEffect(() => { load() }, [load])
  useEffect(() => { // new crashes show up live
    if (!viewActive) return
    const t = setInterval(() => { api.recentErrors().then(setErrors).catch(() => {}) }, 5000)
    return () => clearInterval(t)
  }, [viewActive])
  return (
    <>
      <Sec title={t('Loop log')} setting="loop.log">
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        <div><Button onClick={load} size="sm">{t('Refresh')}</Button></div>
        <pre className="pane-instructions">{lines?.length ? lines.join('\n') : lines ? 'Empty' : ''}</pre>
      </Sec>
      <Sec title={t('Recent errors')} setting="loop.errors">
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
      <SettingRow setting="appearance.dashboard-style" label={t('Style of pages a Bot builds')}>
        {(id) => (
          <select id={id} value={settings.dashboardStyle ?? 'apple-hig'} onChange={(e) => save({ dashboardStyle: e.target.value as SettingsT['dashboardStyle'] })}>
            <option value="apple-hig">{t('Default')}</option>
            <option value="editorial">{t('Editorial')}</option>
            <option value="terminal">{t('Compact')}</option>
            <option value="boathouse">{t('Match Tabs')}</option>
            {settings.dashboardStyle === 'custom' && <option value="custom">{t('Custom (set earlier)')}</option>}
          </select>
        )}
      </SettingRow>
    </>
  )
}

