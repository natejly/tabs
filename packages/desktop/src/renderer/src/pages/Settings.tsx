import {
  ACCENTS, DEFAULT_SETTINGS, customThemeDefs, isCustomThemeId, rescuePatch, setCustomThemes, type CustomTheme, SETTINGS_PAGE_LABELS, THEMES, defaultsDiff, modePatch, pickThemePatch, resetPatch, resolveTheme, themeById, themeMode, type ThemeMode, type Settings as SettingsT,
} from '@boathouse/protocol'
import { useCallback, useEffect, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { emit } from '../lib/bus'
import { themeAttrs } from '../lib/appearance'
import { openThemeEditor, useThemeEditor } from '../lib/themeEditor'
import { CustomThemeList, ThemeEditor, ThemeImportDialog } from '../components/ThemeEditor'
import { CommunityThemes, EnvironmentThemes } from '../components/ThemeSources'
import { Banner, Combobox, Dialog, Segmented, Select, Switch, Button, Tip, askConfirm } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { ADVANCED_PAGES, SETTINGS_GROUPS, SETTINGS_PAGES, currentSettingsPage, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { PLAIN } from '../lib/plain'
import { shownError } from '../lib/visibility'
import { isManaged, MANAGED_NOTICE, useManaged } from '../lib/managed'
import { ErrorBanner, Sec, type Save, type SettingsBlock } from './common'
import { SettingRow } from './settingRow'
import { DisplaySections, ScreenReaderSection } from './SettingsDisplay'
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
import { DevCaps, Usage } from './Usage'
import { Spending } from './SettingsSpending'
import { ApprovalTuning, ResumeSetting, ServiceSetting, SafetyPage } from './SettingsSafety'
import { GetStarted } from './SettingsGetStarted'
import { SettingsSearch } from './SettingsSearch'
import { ShortcutsPage } from './SettingsShortcuts'
import { AboutPage } from './SettingsAbout'
import { LabsPage } from './SettingsLabs'
import { CliUpdates } from './SettingsCliUpdates'
import { RecentErrors } from './RecentErrors'
import { FOOTER_LINKS, setFooterHidden, useFooterHidden } from '../lib/railFooter'
import { HealthPage } from './Health'
import { DiagnosticsPage } from './Diagnostics'
import { SetupChecklist } from '../components/SetupChecklist'
import { MemoryTuning } from '../plugins/memory/SettingsMemory'
import { useViewActive } from '../components/KeepAlive'
import { ArchivedSessions } from '../plugins/claude-code/ArchivedSessions'

// plugins/<id>/settings.tsx exports `settingsPages`: blocks that join a core page. No edit here to add a plugin's.
const BLOCKS: SettingsBlock[] = Object.values(import.meta.glob<{ settingsPages: Record<string, SettingsBlock> }>('../plugins/*/settings.tsx', { eager: true })).flatMap((m) => Object.values(m.settingsPages))

/** Core owns the page list, labels and order; plugins only add blocks to a page. */
const ICONS: Record<SettingsPage, IconName> = {
  general: 'settings', appearance: 'pick', chat: 'chat', backends: 'laptop', models: 'sparkle', tools: 'plug', safety: 'lock', connections: 'apps', shortcuts: 'key', voice: 'mic', archive: 'folder', advanced: 'tool', labs: 'asterisk', about: 'info',
  'advanced/tuning': 'activity', 'advanced/engines': 'terminal', 'advanced/server': 'globe',
}
const CORE_PAGES = Object.fromEntries(SETTINGS_PAGES.map((id) => [id, { label: SETTINGS_PAGE_LABELS[id], icon: ICONS[id] }])) as Record<SettingsPage, { label: string; icon: IconName }>

// nav.ts SETTINGS_PAGES owns tab order.
const PAGES: { id: SettingsPage; label: string; icon: IconName }[] = SETTINGS_PAGES.map((id) => ({ id, ...CORE_PAGES[id] }))

/** The plugin blocks that join `page`, after the page's own sections. */
function PluginBlocks({ page, save, devMode }: { page: SettingsPage; save: Save; devMode: boolean }) {
  return <>{BLOCKS.filter((b) => b.page === page).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((b, i) => <b.Page key={i} save={save} devMode={devMode} />)}</>
}

/** Restore defaults: every row with a known default goes back to it, after a confirm that says how many. Safety rows stay (defaultsDiff `all: false`). */
function RestoreDefaults() {
  const { settings, patchSettings } = useApp()
  const managed = useManaged()
  const rows = defaultsDiff(settings, DEFAULT_SETTINGS, { all: false }).filter((r) => !isManaged(managed, r.key)) // a managed setting cannot be restored
  const restore = async () => {
    const ok = await askConfirm({ title: 'Restore defaults?', body: `${rows.length} setting${rows.length === 1 ? '' : 's'} will go back to ${rows.length === 1 ? 'its' : 'their'} default: ${rows.slice(0, 6).map((x) => x.label).join(', ')}${rows.length > 6 ? ` and ${rows.length - 6} more` : ''}. Safety and approval settings are not changed.`, confirmLabel: 'Restore defaults', danger: true })
    if (ok) patchSettings(resetPatch(rows, settings, DEFAULT_SETTINGS) as never).catch(notifyError)
  }
  return <Button size="sm" variant="ghost" icon="undo" disabled={rows.length === 0} onClick={() => void restore()}>Restore defaults</Button>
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
    <button key={p.id} role="tab" id={`set-tab-${p.id}`} aria-controls="set-panel" aria-label={p.label} aria-selected={p.id === cur} tabIndex={p.id === cur ? 0 : -1} onClick={() => setPage(p.id)}>
      <Icon name={p.icon} size={15} />
      <span className="grow">{p.label}</span>
    </button>
  )
  const groups = SETTINGS_GROUPS.map((g) => ({ ...g, tabs: g.pages.map((id) => pages.find((p) => p.id === id)).filter((p): p is (typeof PAGES)[number] => !!p) })).filter((g) => g.tabs.length > 0)

  return (
    <Dialog bare label="Settings" onClose={() => setView('chat')} escapeKeepsFields className="settings-modal" scrimClassName="settings-scrim">
    <div className="settings">
      <div className="set-nav-wrap">
        <SettingsSearch />
        <div className={devMode ? 'set-nav' : 'set-nav plain'} role="tablist" aria-orientation="vertical" aria-label="Settings pages" onKeyDown={arrows}>
          {groups.map((g) => (
            <div key={g.label} className="set-group-box" role="presentation">
              <div className={g.heading ? 'set-group' : 'set-group sr-only'} role="presentation">{g.label}</div>
              {g.tabs.map(tab)}
            </div>
          ))}
        </div>
      </div>
      <div className="settings-main">
        <header className="set-header">
          <nav aria-label="Breadcrumb" className="set-crumb"><span>Settings</span><Icon name="chevron" size={11} /><span aria-current="page">{CORE_PAGES[cur].label}</span></nav>
          <span className="grow" />
          <RestoreDefaults />
          <Button variant="ghost" size="sm" icon="x" aria-label="Close settings" onClick={() => setView('chat')} />
        </header>
      <div className="settings-body">
        <div className="settings-page" id="set-panel" role="tabpanel" aria-labelledby={`set-tab-${cur}`}>
          <h1 className="sr-only">{CORE_PAGES[cur].label}</h1>
          <select className="set-select" aria-label="Settings page" value={cur} onChange={(e) => setPage(e.target.value as SettingsPage)}>
            {groups.map((g) => <optgroup key={g.label} label={g.label}>{g.tabs.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>)}
          </select>
          {managed.managed && <Banner kind="info" data-testid="managed-notice">{managed.organization ? `${MANAGED_NOTICE} (${managed.organization})` : MANAGED_NOTICE}</Banner>}
          {err && <Banner kind="error" onDismiss={() => setErr(null)}>{shownError(err, devMode)}</Banner>}
          {cur === 'general' && (
            <>
            <GetStarted />
            <Placed title="Browser" place="browser" setting="general.browser" />
            <AppViewBlock id="boathouse-browser" bare />
            <Sec title="Bots">
              <SettingRow label="New Bot" desc="Create another Bot with its own name, model and permissions.">
                <Button icon="plus" onClick={() => setEditor({})}>New Bot</Button>
              </SettingRow>
            </Sec>
            <Sec title="Time and work"><TimezoneSection save={save} /><PowerSection save={save} /><ResumeSetting /><ServiceSetting /></Sec>
            <Sec title="Confirmations">
              <SettingRow setting="general.confirm-delete" label="Confirm before deleting" desc="Ask before a Bot or crew is deleted from the sidebar menu. Off deletes at once.">
                <Switch checked={settings.confirmDelete !== false} label="Confirm before deleting" onChange={(v) => void save({ confirmDelete: v })} />
              </SettingRow>
              <SettingRow setting="general.confirm-unpin" label="Confirm before unpinning" desc="Ask before a pinned Bot, site or coding session is unpinned. Off unpins at once.">
                <Switch checked={settings.confirmUnpin === true} label="Confirm before unpinning" onChange={(v) => void save({ confirmUnpin: v })} />
              </SettingRow>
              <SettingRow setting="general.confirm-archive" label="Confirm before archiving" desc="Ask before a coding session is archived or settled. Off does it at once; Undo still brings it back.">
                <Switch checked={settings.confirmArchive === true} label="Confirm before archiving" onChange={(v) => void save({ confirmArchive: v })} />
              </SettingRow>
            </Sec>
            </>
          )}
          {cur === 'appearance' && <Appearance save={save} />}
          {cur === 'chat' && <ChatSettings save={save} />}
          {cur === 'labs' && <LabsPage />}
          {cur === 'archive' && <ArchivedSessions />}
          {cur === 'about' && <AboutPage />}
          {cur === 'models' && (usage
            ? <Usage onBack={() => setUsage(false)} />
            : <><ModelDefaults save={save} /><ProvidersSec /><LocalModels /><CodingAgents /><CliUpdates /><Spending save={save} onUsage={() => setUsage(true)} /></>)}
          {cur === 'backends' && <BackendsSection setting="health.server" />}
          {cur === 'tools' && blocks}
          {cur === 'voice' && blocks}
          {cur === 'safety' && <SafetyPage save={save} />}
          {cur === 'connections' && (
            <>
            <Apps view="connections" onDetail={setAppOpen} />
            {!appOpen && <>{blocks}<NotifySetup onChanged={() => {}} lead={<PhoneAlertsSwitch save={save} />} /></>}
            </>
          )}
          {cur === 'shortcuts' && <ShortcutsPage />}
          {cur === 'advanced' && (
            <>
            <Sec title="Models"><ModelsAdvanced save={save} /></Sec>
            <Sec title="Work"><Webhooks save={save} /><DashboardStyle save={save} /></Sec>
            <CapabilityEngines />
            <Sec title="Setup"><SetupChecklist setting="health.checklist" /></Sec>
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

function Appearance({ save }: { save: Save }) {
  const { settings } = useApp()
  // Painted from the theme data, never var(--accent): that mirrors whatever is picked and made the default swatch unidentifiable.
  const def = themeById(themeAttrs(settings.theme, undefined, settings).id)
  const themes = settings.customThemes ?? []
  const editing = useThemeEditor()
  const [importing, setImporting] = useState(false)
  useEffect(() => () => openThemeEditor(null), []) // leaving Settings closes the editor (its unmount drops the live preview)
  // Register the new list before picking: the pick patch reads the base of a theme that only exists in this list.
  const saveThemes = async (next: CustomTheme[], pick?: CustomTheme): Promise<void> => {
    setCustomThemes(next)
    const gone = [settings.theme, settings.themeLight, settings.themeDark].some((id) => isCustomThemeId(id) && !next.some((c) => c.id === id))
    await save({ customThemes: next, ...(pick ? pickThemePatch(settings, pick.id) : {}), ...(gone ? rescuePatch(settings) : {}) }) // a removed theme in use falls back to the stock pair
  }
  const swatch = (a: SettingsT['accent']): string => a === 'default' ? def.t.accent : ACCENTS[a as keyof typeof ACCENTS][def.base === 'dark' ? 'd' : 'l'][0]
  return (
    <>
    <Sec title="Look and feel">
      <SettingRow setting="appearance.theme" label="Mode" desc="System follows the OS between your light and dark themes. Light and Dark pin one. ⌘⌥⇧A cycles the mode.">
        <Segmented<string> label="Mode" value={themeMode(settings.theme)} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={(v) => void save(modePatch(settings, v as ThemeMode))} />
      </SettingRow>
      {(['light', 'dark'] as const).map((b) => {
        const list = [...THEMES, ...customThemeDefs()].filter((t) => t.base === b), cur = themeById(resolveTheme({ theme: 'system', themeLight: settings.themeLight, themeDark: settings.themeDark }, b === 'dark'))
        return (
          <SettingRow key={b} setting={`appearance.theme-${b}`} label={b === 'light' ? 'Light theme' : 'Dark theme'} desc={b === 'light' ? 'Used in Light mode and in System mode while the OS is light.' : 'Used in Dark mode and in System mode while the OS is dark.'}>
            <Combobox label={b === 'light' ? 'Light theme' : 'Dark theme'} value={cur.label} options={list.map((t) => t.label)} onChange={(v) => { const t = list.find((x) => x.label === v); if (t) void save(pickThemePatch(settings, t.id)) }} />
          </SettingRow>
        )
      })}
      <SettingRow setting="appearance.custom-themes" label="Custom themes" desc="Make your own, or add a T3 Code or VS Code theme file. ⌘⌥⇧T opens the editor." block>
        <CustomThemeList themes={settings.customThemes ?? []} onChange={(next, pick) => { void saveThemes(next, pick) }} onImport={() => setImporting(true)} />
      </SettingRow>
      <SettingRow setting="appearance.community-themes" label="Community themes" desc="Search VS Code theme extensions on Open VSX and install them. One extension can bring several variants." block>
        <CommunityThemes themes={themes} onChange={(next) => { void saveThemes(next) }} />
      </SettingRow>
      <SettingRow setting="appearance.environment-themes" label="Themes on this computer" desc="Themes published from this computer's themes folder with the tabs theme command, or by a Bot you approved. Use switches to one; Follow keeps it updated; Duplicate makes your own copy." block>
        <EnvironmentThemes themes={themes} />
      </SettingRow>
      <SettingRow setting="appearance.liquid-glass" label="Liquid Glass" desc="Frosted, reflective surfaces like Messages on macOS 27.">
        <Switch checked={settings.liquidGlass !== false} label="Liquid Glass" onChange={(v) => void save({ liquidGlass: v })} />
      </SettingRow>
      {settings.liquidGlass !== false && (
        <SettingRow setting="appearance.glass-opacity" label="Glass opacity" desc="How see-through the glass is. Lower shows more of the desktop.">
          <span className="g-opacity"><input type="range" min={40} max={100} step={5} value={settings.glassOpacity ?? 80} aria-label="Glass opacity" onChange={(e) => void save({ glassOpacity: Number(e.target.value) })} /><span aria-hidden>{settings.glassOpacity ?? 80}</span></span>
        </SettingRow>
      )}
      <SettingRow setting="appearance.contrast" label="Contrast" desc="Makes secondary text and borders stronger (above 100) or softer (below 100). Works with Liquid Glass on or off.">
        <span className="g-opacity"><input type="range" min={50} max={200} step={10} value={settings.contrast ?? 100} aria-label="Contrast" onChange={(e) => void save({ contrast: Number(e.target.value) })} /><span aria-hidden>{settings.contrast ?? 100}</span></span>
      </SettingRow>
      <SettingRow setting="appearance.panel-animation" label="Panel animations" desc="How long the sidebar and tabs take to slide in and out, in milliseconds. 0 turns them off. Reduce Motion in System Settings always wins.">
        <span className="g-opacity"><input type="range" min={0} max={400} step={50} value={settings.panelAnimation ?? 200} aria-label="Panel animations" onChange={(e) => void save({ panelAnimation: Number(e.target.value) })} /><span aria-hidden>{settings.panelAnimation ?? 200} ms</span></span>
      </SettingRow>
      <SettingRow setting="appearance.sidebar-links" label="Sidebar links" desc="Shortcuts at the foot of the sidebar. Settings always stays. Kept per computer.">
        <SidebarLinkSwitches />
      </SettingRow>
      <SettingRow setting="appearance.panel-side" label="Panel side" desc="Where the ⌘I tabs sit: on the left of the chat, or on the right.">
        <Segmented label="Panel side" value={settings.stageSide ?? 'right'} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} onChange={(v) => void save({ stageSide: v })} />
      </SettingRow>
      <SettingRow setting="appearance.bot-names" label="Show Bot names" desc="Show each Bot's name under its icon in the sidebar (⌘B shows or hides it). Pinned sites show their names too.">
        <Switch checked={settings.showBotNames === true} label="Show Bot names" onChange={(v) => void save({ showBotNames: v })} />
      </SettingRow>
      <SettingRow setting="appearance.accent" label="Accent" block>
        <div className="swatches" role="radiogroup" aria-label="Accent">
          {(['default', ...Object.keys(ACCENTS)] as SettingsT['accent'][]).map((a) => (
            <Tip key={a} label={a}><button type="button" role="radio" aria-checked={(settings.accent ?? 'default') === a} aria-label={a} className="swatch" style={{ '--sw': swatch(a) } as CSSProperties} onClick={() => save({ accent: a })} /></Tip>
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
    </Sec>
    <DisplaySections save={save} />
    {editing && <ThemeEditor key={editing} id={editing} themes={themes} onClose={() => openThemeEditor(null)} onSave={(next, saved) => { openThemeEditor(null); void saveThemes(next, saved) }} />}
    {importing && <ThemeImportDialog themes={themes} onClose={() => setImporting(false)} onDone={(next, added) => { setImporting(false); void saveThemes(next, added) }} />}
    </>
  )
}

/** Settings > Chat: what the chat transcripts show. */
function ChatSettings({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
    <Sec title="Bot chats">
      <SettingRow setting="appearance.bot-tool-calls" label="Show tool calls" desc="Show the tools a Bot runs in Bot and Crew chats. Off keeps just the messages, files and approvals.">
        <Switch checked={settings.showBotToolCalls !== false} label="Show tool calls in Bot chats" onChange={(v) => void save({ showBotToolCalls: v })} />
      </SettingRow>
    </Sec>
    <Sec title="Bot replies">
      <SettingRow setting="chat.tool-call-filter" label="Tool calls to keep" desc="With tool calls shown: keep every one, only the ones that failed (a call stays visible while it runs), or Zen: just your messages and the last reply of each turn. Applies to Bot chats and coding sessions; approvals, questions and errors always show. Turn tool calls off above to hide them all.">
        <Segmented<string> label="Tool calls to keep" value={settings.toolCallFilter ?? 'all'} options={[{ value: 'all', label: 'All' }, { value: 'failures', label: 'Failures only' }, { value: 'zen', label: 'Zen' }]} onChange={(v) => void save({ toolCallFilter: v as SettingsT['toolCallFilter'] })} />
      </SettingRow>
      <SettingRow setting="chat.response-streaming" label="Response streaming" desc="Wait shows a reply once it is finished. Paragraphs shows each finished paragraph or code block as it completes (Dev mode always shows the live text).">
        <Segmented<string> label="Response streaming" value={settings.responseStreaming ?? 'full'} options={[{ value: 'full', label: 'Wait for full reply' }, { value: 'paragraph', label: 'Finished paragraphs' }]} onChange={(v) => void save({ responseStreaming: v as SettingsT['responseStreaming'] })} />
      </SettingRow>
    </Sec>
    <ScreenReaderSection save={save} />
    <Sec title="Composer">
      <SettingRow setting="chat.send-shortcut" label="Send shortcut" desc="Shift+Enter always adds a new line.">
        <Segmented<string> label="Send shortcut" value={settings.sendShortcut ?? 'enter'} options={[{ value: 'enter', label: 'Enter' }, { value: 'modMultiline', label: '⌘/Ctrl+Enter for multi-line' }, { value: 'mod', label: 'Always ⌘/Ctrl+Enter' }]} onChange={(v) => void save({ sendShortcut: v as SettingsT['sendShortcut'] })} />
      </SettingRow>
      <SettingRow setting="chat.follow-up" label="Follow-ups while a reply runs" desc="Steer hands a message you send to the running turn at its next step. Queue waits for the turn to finish. Applies to Enter; the buttons next to Send always say what they do.">
        <Segmented<string> label="Follow-ups while a reply runs" value={settings.followUpDefault ?? 'steer'} options={[{ value: 'steer', label: 'Steer' }, { value: 'queue', label: 'Queue' }]} onChange={(v) => void save({ followUpDefault: v as SettingsT['followUpDefault'] })} />
      </SettingRow>
      <SettingRow setting="chat.subagent-click" label="Subagents and side chats" desc="Where they open. In the side panel (default): a subagent's timeline and a side chat open as a tab beside the session. In the main view: a subagent expands in place and a side chat replaces the open view. ⌘/Ctrl-click or middle-click on a subagent does the other.">
        <Segmented<string> label="Subagents and side chats" value={settings.subagentClick ?? 'tab'} options={[{ value: 'tab', label: 'Side panel' }, { value: 'main', label: 'Main view' }]} onChange={(v) => void save({ subagentClick: v as SettingsT['subagentClick'] })} />
      </SettingRow>
      <SettingRow setting="chat.resize-images" label="Resize images" desc="Shrink attached images to 2000 px on the long edge. Off keeps the originals, up to 10 MB each.">
        <Switch checked={settings.resizeImages !== false} label="Resize images" onChange={(v) => void save({ resizeImages: v })} />
      </SettingRow>
      <SettingRow setting="chat.slash-skills" label="Skills in the slash menu" desc="Type / to see the Bot's installed skills next to the commands. Picking one writes a line asking the Bot to use it.">
        <Switch checked={settings.slashSkills !== false} label="Skills in the slash menu" onChange={(v) => void save({ slashSkills: v })} />
      </SettingRow>
      <SettingRow setting="chat.hidden-skills" label="Hidden skills" desc="Kept out of the $ and / menus, and hidden from Claude Code, Codex and your Bots. Remove a name to show the skill again.">
        <HiddenSkills hidden={settings.disabledSkills ?? []} save={(next) => void save({ disabledSkills: next })} />
      </SettingRow>
      <SettingRow setting="chat.open-last-message" label="Open chats at your last message" desc="A chat opens with your last message at the top instead of at the newest reply.">
        <Switch checked={settings.openAtLastMessage === true} label="Open chats at your last message" onChange={(v) => void save({ openAtLastMessage: v })} />
      </SettingRow>
      <SettingRow setting="chat.rich-composer" label="Rich text composer" desc="The message box shows Markdown as you type: bold, lists, quotes, headings and code blocks (with a language picker) look styled, and the markers show where the caret is. Shift+Enter continues a list or quote, Tab nests it. The agent still receives the exact Markdown. Off is the plain box.">
        <Switch checked={settings.richComposer === true} label="Rich text composer" onChange={(v) => void save({ richComposer: v })} />
      </SettingRow>
      <SettingRow setting="chat.large-paste" label="Attach large pastes" desc="A paste of 32 KiB or more becomes a text file instead of filling the box. ⌘/Ctrl+Shift+V pastes it inline.">
        <Switch checked={settings.largePasteAttach !== false} label="Attach large pastes" onChange={(v) => void save({ largePasteAttach: v })} />
      </SettingRow>
      <SettingRow setting="chat.secret-paste" label="Protect pasted API keys" desc="A pasted API key becomes a chip you save to the vault; the message carries a reference, not the key. ⌘/Ctrl+Shift+V pastes it as text.">
        <Switch checked={settings.secretPasteGuard !== false} label="Protect pasted API keys" onChange={(v) => void save({ secretPasteGuard: v })} />
      </SettingRow>
    </Sec>
    <Sec title="Coding sessions">
      <SettingRow setting="appearance.code-tool-calls" label="Show tool calls" desc="Show the commands and edits a Claude Code or Codex session runs. Off keeps just the messages, files and approvals.">
        <Switch checked={settings.showCodeToolCalls !== false} label="Show tool calls in coding sessions" onChange={(v) => void save({ showCodeToolCalls: v })} />
      </SettingRow>
    </Sec>
    </>
  )
}

function Webhooks({ save }: { save: Save }) {
  const { settings, devMode } = useApp()
  return (
    <>
    <SettingRow setting="health.webhooks" label="Let other apps start routines" desc={devMode ? 'Lets a routine be started by a web link (webhook).' : 'Lets another app start a routine by opening a private link.'}>
      <Switch checked={settings.allowWebhooks !== false} label="Let other apps start routines" onChange={(v) => void save({ allowWebhooks: v })} />
    </SettingRow>
    <SettingRow setting="health.hold-webhooks" label="Replay held webhooks" desc="Accepts webhooks that a relay you run kept while this computer was off, and runs them when it is back (a routine can skip old ones). Off by default. Needs a relay that Tabs does not provide; unverified.">
      <Switch checked={settings.holdWebhooks === true} label="Replay held webhooks" onChange={(v) => void save({ holdWebhooks: v })} />
    </SettingRow>
    <SettingRow setting="health.gate-scripts" label="Gate scripts on routines" desc="Lets a routine run a shell command before each timed run and skip the run when it fails. Off by default: the command runs on this computer.">
      <Switch checked={settings.routineGateScripts === true} label="Gate scripts on routines" onChange={(v) => void save({ routineGateScripts: v })} />
    </SettingRow>
    <SettingRow setting="health.agent-schedules" label="Let coding agents schedule tasks" desc="Lets a coding session's agent create, list, run and delete scheduled tasks. Off by default: the tasks run unattended later.">
      <Switch checked={settings.agentSchedules === true} label="Let coding agents schedule tasks" onChange={(v) => void save({ agentSchedules: v })} />
    </SettingRow>
    </>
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


function PowerSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <SettingRow setting="general.keep-awake" label="Keep this Mac awake while work runs" desc="Stops macOS suspending Tabs while a Bot or coding session is working. A closed lid still sleeps.">
        <Switch checked={settings.keepAwake !== false} label="Keep this Mac awake while work runs" onChange={(v) => void save({ keepAwake: v })} />
      </SettingRow>
      <SettingRow setting="general.hold-to-quit" label="Hold ⌘Q to quit" desc="A single ⌘Q only shows a hint. Hold it or press it twice to quit. The Quit menu item and the tray still quit at once.">
        <Switch checked={settings.warnBeforeQuit !== false} label="Hold ⌘Q to quit" onChange={(v) => void save({ warnBeforeQuit: v })} />
      </SettingRow>
      {settings.warnBeforeQuit !== false && (
        <SettingRow setting="general.quit-mode" label="Quit shortcut" desc="Hold ⌘Q or press it twice (default), or press it twice only. Turn the switch above off to quit on one press.">
          <Segmented<string> label="Quit shortcut" value={settings.quitMode ?? 'hold'} options={[{ value: 'hold', label: 'Hold or press twice' }, { value: 'double', label: 'Press twice' }]} onChange={(v) => void save({ quitMode: v as SettingsT['quitMode'] })} />
        </SettingRow>
      )}
      <SettingRow setting="general.power-profile" label="Power profile" desc="Battery saver pauses background indexing, fetches, pull request checks and engine checks whenever the Mac is on battery, and checks three times less often. Performance checks twice as often and never pauses for battery.">
        <Segmented<string> label="Power profile" value={settings.powerProfile ?? 'balanced'} options={[{ value: 'balanced', label: 'Balanced' }, { value: 'performance', label: 'Performance' }, { value: 'battery', label: 'Battery saver' }]} onChange={(v) => void save({ powerProfile: v as SettingsT['powerProfile'] })} />
      </SettingRow>
      <SettingRow setting="general.pause-locked" label="Pause background work when locked" desc="Background indexing, fetches and engine checks wait while the screen is locked.">
        <Switch checked={settings.pauseWhenLocked !== false} label="Pause background work when locked" onChange={(v) => void save({ pauseWhenLocked: v })} />
      </SettingRow>
      <SettingRow setting="general.pause-low-power" label="Pause background work in Low Power Mode" desc="Background indexing, fetches and engine checks wait while macOS Low Power Mode is on.">
        <Switch checked={settings.pauseWhenLowPower !== false} label="Pause background work in Low Power Mode" onChange={(v) => void save({ pauseWhenLowPower: v })} />
      </SettingRow>
      <SettingRow setting="general.power-check" label="Check power state every" desc="How often Tabs reads whether the Mac is on battery, in Low Power Mode or locked, which the pauses above follow.">
        <Select label="Check power state every" value={String(settings.powerCheckSeconds ?? 60)} options={[15, 30, 60, 120, 300].map((m) => ({ value: String(m), label: m < 60 ? `Every ${m} seconds` : m === 60 ? 'Every minute (default)' : `Every ${m / 60} minutes` }))} onChange={(v) => void save({ powerCheckSeconds: Number(v) as SettingsT['powerCheckSeconds'] })} />
      </SettingRow>
      <SettingRow setting="general.provider-check" label="Check coding engines every" desc="How often Tabs re-checks each coding engine's command-line tool (sign-in, version, models) in the background. The power profile stretches or shortens it. Git fetches have their own interval in the coding settings.">
        <Select label="Check coding engines every" value={String(settings.providerCheckMinutes ?? 5)} options={[1, 2, 5, 10, 30].map((m) => ({ value: String(m), label: m === 1 ? 'Every minute' : m === 5 ? 'Every 5 minutes (default)' : `Every ${m} minutes` }))} onChange={(v) => void save({ providerCheckMinutes: Number(v) as SettingsT['providerCheckMinutes'] })} />
      </SettingRow>
    </>
  )
}

function TimezoneSection({ save }: { save: Save }) {
  const { settings, instance } = useApp()
  const AUTO_ZONE = `Auto (${instance?.name ?? 'the server'})` // follows the server's own zone
  return (
    <SettingRow setting="general.timezone" label="Timezone">
      {(id) => (
        <Combobox id={id} label="Timezone" value={settings.timezone || AUTO_ZONE} options={[AUTO_ZONE, ...ZONES]} onChange={(v) => save({ timezone: v === AUTO_ZONE ? '' : v })} />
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
      <Sec title="Loop log" setting="loop.log">
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        <div><Button onClick={load} size="sm">Refresh</Button></div>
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
            <option value="boathouse">Match Tabs</option>
            {settings.dashboardStyle === 'custom' && <option value="custom">Custom (set earlier)</option>}
          </select>
        )}
      </SettingRow>
    </>
  )
}

/** Per-computer switches for the sidebar's footer links (Pull requests, Issues, Usage). Settings itself always stays. */
function SidebarLinkSwitches() {
  const hidden = useFooterHidden()
  return (
    <span className="sidebar-links">
      {FOOTER_LINKS.map((l) => <Switch key={l.id} checked={!hidden.includes(l.id)} label={l.label} showLabel onChange={(v) => setFooterHidden(l.id, !v)} />)}
    </span>
  )
}
