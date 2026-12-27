import {
  DEFAULT_SETTINGS, SETTINGS_PAGE_LABELS, defaultsDiff, resetPatch, type Settings as SettingsT,
} from '@boathouse/protocol'
import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { emit } from '../lib/bus'
import { Banner, Combobox, Dialog, Segmented, Switch, Button, askConfirm } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { ADVANCED_PAGES, SETTINGS_GROUPS, SETTINGS_PAGES, currentSettingsPage, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { PLAIN } from '../lib/plain'
import { shownError, toolCalls, toolCallsPatch, zenPatch, type ToolCalls, type ToolSurface } from '../lib/visibility'
import { isManaged, useManaged } from '../lib/managed'
import { ErrorBanner, MoreBlocks, MoreRows, Sec, type Save, type SettingsBlock } from './common'
import { QuietHoursRow } from './QuietHoursRow'
import { isMac } from '../components/ShortcutList'
import { SettingRow } from './settingRow'
import { LanguageTimeRows, ScreenReaderSection } from './SettingsDisplay'
import { CheckInsRow } from '../plugins/routines/ScheduleSettings'
import { HiddenSkills } from '../components/HiddenSkills'
import { LimitsPage, LocalModels, ModelDefaults, ModelEngines, ProvidersSec, BackendsSection } from './SettingsAdvanced'
import { CapabilityEngines, EnginesPage } from './SettingsEngines'
import { NotifySetup } from '../components/apps/NotifySetup'
import { ContextPage } from './SettingsContext'
import { SystemPromptView } from '../components/SystemPromptView'
import { PluginSettings } from '../components/PluginSurfaces'
import { SchemaSettings } from '../plugins/SchemaSettings'
import { CodingPage } from './SettingsCoding'
import { Apps } from './Apps'
import { Usage } from './Usage'
import { ApprovalTuning, ResumeSetting, ServiceSetting, SafetyPage } from './SettingsSafety'
import { GetStarted } from './SettingsGetStarted'
import { SettingsSearch } from './SettingsSearch'
import { AppearancePage } from '../components/appearance/AppearancePage'
import { ShortcutsPage } from './SettingsShortcuts'
import { AboutPage, DatabaseRows } from './SettingsAbout'
import { LabsPage } from './SettingsLabs'
import { UpdateReady } from './UpdateReady'
import { DiagnosticsPage } from './Diagnostics'
import { SetupChecklist } from '../components/SetupChecklist'
import { MemoryTuning } from '../plugins/memory/SettingsMemory'
import { SnapShotsPage } from './SettingsSnapShots'
import { ArchivedSessions } from '../plugins/claude-code/ArchivedSessions'
import { t } from '../../../shared/i18n'
import { localZone } from '../lib/timeFormat'

// plugins/<id>/settings.tsx exports `settingsPages`: blocks that join a core page. No edit here to add a plugin's.
const BLOCKS: SettingsBlock[] = Object.values(import.meta.glob<{ settingsPages: Record<string, SettingsBlock> }>('../plugins/*/settings.tsx', { eager: true })).flatMap((m) => Object.values(m.settingsPages))

/** Core owns the page list, labels and order; plugins only add blocks to a page. */
const ICONS: Record<SettingsPage, IconName> = {
  general: 'settings', appearance: 'pick', chat: 'chat', browser: 'globe', backends: 'laptop', models: 'sparkle', coding: 'terminal', usage: 'activity', safety: 'lock', connections: 'apps', shortcuts: 'key', voice: 'mic', snapshots: 'image', archive: 'folder', advanced: 'tool', labs: 'asterisk', about: 'info',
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
  const { patchSettings, devMode, page, setPage, setView } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [engineOpen, setEngineOpen] = useState(false)
  const allowed = visibleSettingsPages(devMode)
  const pages = PAGES.filter((p) => allowed.includes(p.id))
  const managed = useManaged()
  const cur = currentSettingsPage(page, pages.map((p) => p.id))

  // Keyboard users start inside Settings, on the current page's nav item. Esc (in the Dialog) closes it; a field, menu or dialog that wants Esc keeps it.
  useEffect(() => { document.querySelector<HTMLElement>('.set-nav [role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }) }, [])
  // A page opened from search or a link shows its nav item, also in a short window.
  useEffect(() => { document.querySelector('.set-nav [role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [cur])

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
          {cur === 'general' && <GeneralSettings save={save} />}
          {cur === 'browser' && (
            <PluginSettings place="browser" />
          )}
          {cur === 'appearance' && <AppearancePage save={save} />}
          {cur === 'chat' && <ChatSettings save={save} />}
          {cur === 'labs' && <LabsPage />}
          {cur === 'snapshots' && <SnapShotsPage />}
          {cur === 'archive' && <ArchivedSessions />}
          {cur === 'about' && <AboutPage />}
          {cur === 'models' && <><ProvidersSec /><ModelDefaults save={save} /><LocalModels /></>}
          {cur === 'coding' && <CodingPage>{blocks}</CodingPage>}
          {cur === 'usage' && <Usage />}
          {cur === 'backends' && <><BackendsSection setting="health.server" />{blocks}</>}
          {cur === 'voice' && blocks}
          {cur === 'safety' && <SafetyPage save={save} />}
          {cur === 'connections' && <Apps view="connections" blocks={BLOCKS.filter((b) => b.page === 'connections').sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((b, i) => ({ order: b.order ?? 0, node: <b.Page key={i} save={save} devMode={devMode} /> }))} />}
          {cur === 'shortcuts' && <ShortcutsPage />}
          {cur === 'advanced' && (
            <>
            <Sec title={t('Work')}><Webhooks save={save} /></Sec>
            <CapabilityEngines />
            <Sec title={t('Setup')}><SetupChecklist setting="health.checklist" /></Sec>
            <Sec title={t('Storage')}><DatabaseRows /></Sec>
            {blocks}
            </>
          )}
          {cur === 'advanced/tuning' && <><ContextPage save={save} /><SystemPromptView /><LimitsPage save={save} /><MemoryTuning /></>}
          {cur === 'advanced/engines' && <>{!engineOpen && <EnginesPage />}<Apps view="engines" onDetail={setEngineOpen} />{!engineOpen && <><ModelEngines save={save} />{blocks}</>}</>}
          {cur === 'advanced/server' && <DiagnosticsPage save={save} extra={<LoopLog />}>{blocks}</DiagnosticsPage>}
        </div>
      </div>
      </div>
    </div>
    </Dialog>
  )
}

/** Settings > Chat: what transcripts show and how the message box behaves. */
function ChatSettings({ save }: { save: Save }) {
  const { settings } = useApp()
  const toolCallOptions = [{ value: 'all', label: t('All') }, { value: 'failures', label: t('Failures only') }, { value: 'hidden', label: t('Hidden') }]
  const calls = (where: ToolSurface, label: string) => <Segmented<string> label={label} value={toolCalls(settings, where)} options={toolCallOptions} onChange={(v) => void save(toolCallsPatch(where, v as ToolCalls))} />
  return (
    <>
    <Sec title={t('Replies and tool calls')}>
      <SettingRow setting="chat.response-streaming" label={t('Show replies')} desc={t('Coding sessions write live unless this is By paragraph.')}>
        <Segmented<string> label={t('Show replies')} value={settings.responseStreaming ?? 'full'} options={[{ value: 'full', label: t('When finished') }, { value: 'paragraph', label: t('By paragraph') }]} onChange={(v) => void save({ responseStreaming: v as SettingsT['responseStreaming'] })} />
      </SettingRow>
      <SettingRow setting="appearance.bot-tool-calls" label={t('Tool calls in Bot chats')} desc={t('Approvals, questions and errors always show.')}>
        {calls('bot', t('Tool calls in Bot chats'))}
      </SettingRow>
      <SettingRow setting="appearance.code-tool-calls" label={t('Tool calls in coding sessions')} desc={t('The commands and edits a session runs.')}>
        {calls('code', t('Tool calls in coding sessions'))}
      </SettingRow>
      <SettingRow setting="chat.tool-call-filter" label={t('Zen mode')} desc={t('Only your messages and each final reply.')}>
        <Switch checked={settings.toolCallFilter === 'zen'} label={t('Zen mode')} onChange={(v) => void save(zenPatch(settings, v))} />
      </SettingRow>
    </Sec>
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
    </Sec>
    <ScreenReaderSection save={save} />
    <MoreBlocks>
    <Sec title={t('Typing and pasting')}>
      <SettingRow setting="chat.rich-composer" label={t('Rich text composer')} desc={t('Show Markdown formatting as you type.')}>
        <Switch checked={settings.richComposer === true} label={t('Rich text composer')} onChange={(v) => void save({ richComposer: v })} />
      </SettingRow>
      <SettingRow setting="chat.large-paste" label={t('Attach large pastes')} desc={t('Long pastes become a text file. ⌘/Ctrl+Shift+V pastes inline.')}>
        <Switch checked={settings.largePasteAttach !== false} label={t('Attach large pastes')} onChange={(v) => void save({ largePasteAttach: v })} />
      </SettingRow>
      <SettingRow setting="chat.secret-paste" label={t('Protect pasted API keys')} desc={t('Saves them to the vault instead of sending them.')}>
        <Switch checked={settings.secretPasteGuard !== false} label={t('Protect pasted API keys')} onChange={(v) => void save({ secretPasteGuard: v })} />
      </SettingRow>
      <SettingRow setting="chat.resize-images" label={t('Resize images')} desc={t('Shrink images sent to Bots to 2000 px.')}>
        <Switch checked={settings.resizeImages !== false} label={t('Resize images')} onChange={(v) => void save({ resizeImages: v })} />
      </SettingRow>
      <SettingRow setting="chat.slash-skills" label={t('Skills in the slash menu')} desc={t('Type / to see the Bot\'s skills.')}>
        <Switch checked={settings.slashSkills !== false} label={t('Skills in the slash menu')} onChange={(v) => void save({ slashSkills: v })} />
      </SettingRow>
      <SettingRow setting="chat.hidden-skills" label={t('Hidden skills')} desc={t('Kept out of menus and hidden from Bots.')}>
        <HiddenSkills hidden={settings.disabledSkills ?? []} save={(next) => void save({ disabledSkills: next })} />
      </SettingRow>
    </Sec>
    <Sec title={t('Bot chats')}>
      <SettingRow setting="chat.open-last-message" label={t('Open chats at your last message')} desc={t('Instead of at the newest reply.')}>
        <Switch checked={settings.openAtLastMessage === true} label={t('Open chats at your last message')} onChange={(v) => void save({ openAtLastMessage: v })} />
      </SettingRow>
    </Sec>
    <Sec title={t('Coding sessions')}>
      <SettingRow setting="chat.subagent-click" label={t('Subagents and side chats')} desc={t('Where they open. ⌘/Ctrl-click does the other.')}>
        <Segmented<string> label={t('Subagents and side chats')} value={settings.subagentClick ?? 'tab'} options={[{ value: 'tab', label: t('Side panel') }, { value: 'main', label: t('Main view') }]} onChange={(v) => void save({ subagentClick: v as SettingsT['subagentClick'] })} />
      </SettingRow>
      <SettingRow setting="appearance.composer-context" label={t('Keep branch info visible')} desc={t('Host, workspace and branch under a coding message box.')}>
        <Switch checked={settings.keepComposerContext === true} label={t('Keep branch info visible')} onChange={(v) => void save({ keepComposerContext: v })} />
      </SettingRow>
    </Sec>
    </MoreBlocks>
    </>
  )
}

function Webhooks({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
    <SettingRow setting="health.webhooks" label={t('Let other apps start routines')} desc={t('By opening a private link.')}>
      <Switch checked={settings.allowWebhooks !== false} label={t('Let other apps start routines')} onChange={(v) => void save({ allowWebhooks: v })} />
    </SettingRow>
    <MoreRows>
    <SettingRow setting="health.hold-webhooks" label={t('Replay held webhooks')} desc={t('Run webhooks your relay saved while this computer was off.')}>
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

/** Settings > General. */
function GeneralSettings({ save }: { save: Save }) {
  const { settings, instance } = useApp()
  // Screen lock and Low Power Mode are read by the server, and only on a Mac.
  const serverMac = instance?.platform ? instance.platform === 'darwin' : isMac()
  return (
    <>
    <NotifySetup onChanged={() => {}} lead={<><PhoneAlertsSwitch save={save} /><QuietHoursRow /></>} />
    <Sec title={t('Language and time')}>
      <LanguageTimeRows save={save} />
      <TimezoneRow save={save} />
    </Sec>
    <Sec title={t('Background work')}>
      <SettingRow setting="general.keep-awake" label={t('Keep this Mac awake while work runs')} desc={t('So sleep does not stop a running Bot. A closed lid still sleeps.')}>
        <Switch checked={settings.keepAwake !== false} label={t('Keep this Mac awake while work runs')} onChange={(v) => void save({ keepAwake: v })} />
      </SettingRow>
      <CheckInsRow />
      <ResumeSetting /><SchemaSettings id="failures" save={save} setting="autonomy.retry" /><ServiceSetting />
      <MoreRows>
      <SettingRow setting="general.power-profile" label={t('Power profile')} desc={t('Battery saver does less background work.')}>
        <Segmented<string> label={t('Power profile')} value={settings.powerProfile ?? 'balanced'} options={[{ value: 'balanced', label: t('Balanced') }, { value: 'performance', label: t('Performance') }, { value: 'battery', label: t('Battery saver') }]} onChange={(v) => void save({ powerProfile: v as SettingsT['powerProfile'] })} />
      </SettingRow>
      {serverMac && <SettingRow setting="general.pause-locked" label={t('Pause background work when locked')} desc={t('Indexing and checks wait while the screen is locked.')}>
        <Switch checked={settings.pauseWhenLocked !== false} label={t('Pause background work when locked')} onChange={(v) => void save({ pauseWhenLocked: v })} />
      </SettingRow>}
      {serverMac && <SettingRow setting="general.pause-low-power" label={t('Pause background work in Low Power Mode')} desc={t('Indexing and checks wait while Low Power Mode is on.')}>
        <Switch checked={settings.pauseWhenLowPower !== false} label={t('Pause background work in Low Power Mode')} onChange={(v) => void save({ pauseWhenLowPower: v })} />
      </SettingRow>}
      </MoreRows>
    </Sec>
    <Sec title={t('Confirmations')}>
      <SettingRow setting="general.confirm-delete" label={t('Confirm before deleting')} desc={t('Ask before deleting a Bot or crew from the sidebar.')}>
        <Switch checked={settings.confirmDelete !== false} label={t('Confirm before deleting')} onChange={(v) => void save({ confirmDelete: v })} />
      </SettingRow>
      <SettingRow setting="general.confirm-unpin" label={t('Confirm before unpinning')} desc={t('Ask before something pinned is unpinned.')}>
        <Switch checked={settings.confirmUnpin === true} label={t('Confirm before unpinning')} onChange={(v) => void save({ confirmUnpin: v })} />
      </SettingRow>
      <SettingRow setting="general.confirm-archive" label={t('Confirm before archiving')} desc={t('Ask before archiving a session from the list.')}>
        <Switch checked={settings.confirmArchive === true} label={t('Confirm before archiving')} onChange={(v) => void save({ confirmArchive: v })} />
      </SettingRow>
      {isMac() && <SettingRow setting="general.hold-to-quit" label={t('Warn before quitting')} desc={t('What one press of ⌘Q does.')}>
        <Segmented<string> label={t('Warn before quitting')} value={settings.warnBeforeQuit === true ? settings.quitMode ?? 'hold' : 'off'} options={[{ value: 'off', label: t('Off') }, { value: 'hold', label: t('Hold or press twice') }, { value: 'double', label: t('Press twice') }]} onChange={(v) => void save(v === 'off' ? { warnBeforeQuit: false } : { warnBeforeQuit: true, quitMode: v as SettingsT['quitMode'] })} />
      </SettingRow>}
    </Sec>
    <GetStarted />
    </>
  )
}

/** The on/off switch at the head of the Phone alerts card (the ntfy setup is the rest of the card). Desktop notifications are not affected. */
function PhoneAlertsSwitch({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="general.notifications" label={t('Send alerts')} desc={PLAIN.notifyHint}>
      <Switch checked={settings.budget.ntfy} label={t('Send alerts')} onChange={(v) => void save({ budget: { ...settings.budget, ntfy: v } })} />
    </SettingRow>
  )
}

const LOCAL_ZONE = localZone()
const ZONES: string[] = [...new Set([...((Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []), 'UTC', LOCAL_ZONE])].sort()

function TimezoneRow({ save }: { save: Save }) {
  const { settings } = useApp()
  const auto = t('Automatic') // stored as '', follows the server's own zone
  return (
    <SettingRow setting="general.timezone" label={t('Timezone')} desc={t('Used for schedules, quiet hours and daily totals.')}>
      {(id) => (
        <Combobox id={id} label={t('Timezone')} value={settings.timezone || auto} options={[auto, ...ZONES]} onChange={(v) => save({ timezone: v === auto ? '' : v })} />
      )}
    </SettingRow>
  )
}

function LoopLog() {
  const [lines, setLines] = useState<string[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => {
    setErr(null)
    api.loopLog().then(setLines).catch((e) => { setErr(e); setLines([]) })
  }, [])
  useEffect(() => { load() }, [load])
  return (
    <Sec title={t('Bot activity log')} setting="loop.log">
      <p className="hint">{t('What the agent loop did, newest last. For debugging.')}</p>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <div><Button onClick={load} size="sm">{t('Refresh')}</Button></div>
      <pre className="pane-instructions">{lines?.length ? lines.join('\n') : lines ? 'Empty' : ''}</pre>
    </Sec>
  )
}
