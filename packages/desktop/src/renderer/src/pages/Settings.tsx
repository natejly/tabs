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
import { isManaged, useManaged } from '../lib/managed'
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
import { IntegrationsPage } from './Integrations'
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
  general: 'settings', appearance: 'pick', chat: 'chat', backends: 'laptop', models: 'sparkle', tools: 'plug', safety: 'lock', connections: 'apps', integrations: 'cube', shortcuts: 'key', voice: 'mic', snapshots: 'image', archive: 'folder', advanced: 'tool', labs: 'asterisk', about: 'info',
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
          <Button variant="ghost" size="sm" icon="x" aria-label={t('Close settings')} onClick={() => setView('chat')} />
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
            <Placed title={t('Browser')} place="browser" setting="general.browser" />
            <AppViewBlock id="boathouse-browser" bare />
            <Sec title={t('Bots')}>
              <SettingRow label={t('New Bot')} desc={t('Create another Bot with its own name, model and permissions.')}>
                <Button icon="plus" onClick={() => setEditor({})}>{t('New Bot')}</Button>
              </SettingRow>
            </Sec>
            <Sec title={t('Time and work')}><TimezoneSection save={save} /><PowerSection save={save} /><ResumeSetting /><ServiceSetting /></Sec>
            <Sec title={t('Confirmations')}>
              <SettingRow setting="general.confirm-delete" label={t('Confirm before deleting')} desc={t('Ask before a Bot or crew is deleted from the sidebar menu. Off deletes at once.')}>
                <Switch checked={settings.confirmDelete !== false} label={t('Confirm before deleting')} onChange={(v) => void save({ confirmDelete: v })} />
              </SettingRow>
              <SettingRow setting="general.confirm-unpin" label={t('Confirm before unpinning')} desc={t('Ask before a pinned Bot, site or coding session is unpinned. Off unpins at once.')}>
                <Switch checked={settings.confirmUnpin === true} label={t('Confirm before unpinning')} onChange={(v) => void save({ confirmUnpin: v })} />
              </SettingRow>
              <SettingRow setting="general.confirm-archive" label={t('Confirm before archiving')} desc={t('Ask before a coding session is archived or settled. Off does it at once; Undo still brings it back.')}>
                <Switch checked={settings.confirmArchive === true} label={t('Confirm before archiving')} onChange={(v) => void save({ confirmArchive: v })} />
              </SettingRow>
            </Sec>
            </>
          )}
          {cur === 'appearance' && <Appearance save={save} />}
          {cur === 'chat' && <ChatSettings save={save} />}
          {cur === 'labs' && <LabsPage />}
          {cur === 'snapshots' && <SnapShotsPage />}
          {cur === 'archive' && <ArchivedSessions />}
          {cur === 'about' && <AboutPage />}
          {cur === 'models' && (usage
            ? <Usage onBack={() => setUsage(false)} />
            : <><Sec title={t('Usage')}>
              <SettingRow label={t('Usage')} desc={t('Tokens and cost by Bot, model and day.')}>
                <Button type="button" onClick={() => setUsage(true)} size="sm">{t('Open usage')}</Button>
              </SettingRow>
            </Sec><ModelDefaults save={save} /><ProvidersSec /><LocalModels /><CodingAgents /><CliUpdates /><Spending save={save} onUsage={() => setUsage(true)} /></>)}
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
          {cur === 'integrations' && <IntegrationsPage />}
          {cur === 'shortcuts' && <ShortcutsPage />}
          {cur === 'advanced' && (
            <>
            <Sec title={t('Models')}><ModelsAdvanced save={save} /></Sec>
            <Sec title={t('Work')}><Webhooks save={save} /><DashboardStyle save={save} /></Sec>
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
  const FONT_PICK: Record<string, string> = { system: 'system', inter: 'system', serif: 'serif', mono: 'mono' } // 'inter' is a legacy stored value: it shows as the system font
  const tabsTheme = def.id === 'dark' || def.id === 'light'
  const swatch = (a: SettingsT['accent']): string => a === 'system' ? 'var(--accent-sys, #007aff)' : a === 'default' || a === 'ink' ? def.t.accent : ACCENTS[a as keyof typeof ACCENTS][def.base === 'dark' ? 'd' : 'l'][0]
  const accentNow = settings.accent === undefined || (settings.accent === 'default' && tabsTheme) ? (tabsTheme ? 'system' : 'default') : settings.accent
  const ACCENT_LABEL: Record<string, string> = { system: t('System'), default: t('Theme'), ink: t('Ink') }
  return (
    <>
    <Sec title={t('Look and feel')}>
      <SettingRow setting="appearance.theme" label={t('Mode')} desc={t('System follows the OS between your light and dark themes. Light and Dark pin one. ⌘⌥⇧A cycles the mode.')}>
        <Segmented<string> label={t('Mode')} value={themeMode(settings.theme)} options={[{ value: 'system', label: t('System') }, { value: 'light', label: t('Light') }, { value: 'dark', label: t('Dark') }]} onChange={(v) => void save(modePatch(settings, v as ThemeMode))} />
      </SettingRow>
      {(['light', 'dark'] as const).map((b) => {
        const list = [...THEMES, ...customThemeDefs()].filter((t) => t.base === b), cur = themeById(resolveTheme({ theme: 'system', themeLight: settings.themeLight, themeDark: settings.themeDark }, b === 'dark'))
        return (
          <SettingRow key={b} setting={`appearance.theme-${b}`} label={b === 'light' ? t('Light theme') : t('Dark theme')} desc={b === 'light' ? t('Used in Light mode and in System mode while the OS is light.') : t('Used in Dark mode and in System mode while the OS is dark.')}>
            <Combobox label={b === 'light' ? t('Light theme') : t('Dark theme')} value={cur.label} options={list.map((t) => t.label)} onChange={(v) => { const t = list.find((x) => x.label === v); if (t) void save(pickThemePatch(settings, t.id)) }} />
          </SettingRow>
        )
      })}
      <SettingRow setting="appearance.custom-themes" label={t('Custom themes')} desc={t('Make your own, or add a T3 Code or VS Code theme file. ⌘⌥⇧T opens the editor.')} block>
        <CustomThemeList themes={settings.customThemes ?? []} onChange={(next, pick) => { void saveThemes(next, pick) }} onImport={() => setImporting(true)} />
      </SettingRow>
      <SettingRow setting="appearance.community-themes" label={t('Community themes')} desc={t('Search VS Code theme extensions on Open VSX and install them. One extension can bring several variants.')} block>
        <CommunityThemes themes={themes} onChange={(next) => { void saveThemes(next) }} />
      </SettingRow>
      <SettingRow setting="appearance.environment-themes" label={t('Themes on this computer')} desc={t('Themes published from this computer\'s themes folder with the tabs theme command, or by a Bot you approved. Use switches to one; Follow keeps it updated; Duplicate makes your own copy.')} block>
        <EnvironmentThemes themes={themes} />
      </SettingRow>
      <SettingRow setting="appearance.liquid-glass" label={t('Liquid Glass')} desc={t('Frosted, reflective surfaces like Messages on macOS 27.')}>
        <Switch checked={settings.liquidGlass !== false} label={t('Liquid Glass')} onChange={(v) => void save({ liquidGlass: v })} />
      </SettingRow>
      {settings.liquidGlass !== false && (
        <SettingRow setting="appearance.glass-opacity" label={t('Glass opacity')} desc={t('How see-through the glass is. Lower shows more of the desktop.')}>
          <span className="g-opacity"><input type="range" min={40} max={100} step={5} value={settings.glassOpacity ?? 80} aria-label={t('Glass opacity')} onChange={(e) => void save({ glassOpacity: Number(e.target.value) })} /><span aria-hidden>{settings.glassOpacity ?? 80}</span></span>
        </SettingRow>
      )}
      <SettingRow setting="appearance.contrast" label={t('Contrast')} desc={t('Makes secondary text and borders stronger (above 100) or softer (below 100). Works with Liquid Glass on or off.')}>
        <span className="g-opacity"><input type="range" min={50} max={200} step={10} value={settings.contrast ?? 100} aria-label={t('Contrast')} onChange={(e) => void save({ contrast: Number(e.target.value) })} /><span aria-hidden>{settings.contrast ?? 100}</span></span>
      </SettingRow>
      <SettingRow setting="appearance.panel-animation" label={t('Panel animations')} desc={t('How long the sidebar and tabs take to slide in and out, in milliseconds. 0 turns them off. Reduce Motion in System Settings always wins.')}>
        <span className="g-opacity"><input type="range" min={0} max={400} step={50} value={settings.panelAnimation ?? 200} aria-label={t('Panel animations')} onChange={(e) => void save({ panelAnimation: Number(e.target.value) })} /><span aria-hidden>{t('{v0} ms', { v0: settings.panelAnimation ?? 200 })}</span></span>
      </SettingRow>
      <SettingRow setting="appearance.panel-side" label={t('Panel side')} desc={t('Where the ⌘I tabs sit: on the left of the chat, or on the right.')}>
        <Segmented label={t('Panel side')} value={settings.stageSide ?? 'right'} options={[{ value: 'left', label: t('Left') }, { value: 'right', label: t('Right') }]} onChange={(v) => void save({ stageSide: v })} />
      </SettingRow>
      <SettingRow setting="appearance.bot-names" label={t('Show Bot names')} desc={t('Show each Bot\'s name under its icon in the sidebar (⌘B shows or hides it). Pinned sites show their names too.')}>
        <Switch checked={settings.showBotNames === true} label={t('Show Bot names')} onChange={(v) => void save({ showBotNames: v })} />
      </SettingRow>
      <SettingRow setting="appearance.accent" label={t('Accent')} block>
        <div className="swatches" role="radiogroup" aria-label={t('Accent')}>
          {(['system', ...(tabsTheme ? [] : ['default']), 'ink', ...Object.keys(ACCENTS)] as SettingsT['accent'][]).map((a) => (
            <Tip key={a} label={ACCENT_LABEL[a] ?? a}><button type="button" role="radio" aria-checked={accentNow === a} aria-label={ACCENT_LABEL[a] ?? a} className="swatch" style={{ '--sw': swatch(a) } as CSSProperties} onClick={() => save({ accent: a })} /></Tip>
          ))}
        </div>
      </SettingRow>
      <SettingRow setting="appearance.font" label={t('Font')}>
        {(id) => (
          <select id={id} value={FONT_PICK[settings.fontFamily ?? 'system']} onChange={(e) => save({ fontFamily: e.target.value as SettingsT['fontFamily'] })}>
            <option value="system">{t('System font')}</option>
            <option value="serif">{t('Serif')}</option>
            <option value="mono">{t('Monospace')}</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="appearance.text-size" label={t('Text size')}>
        <Segmented<string> label={t('Text size')} value={settings.density ?? 'default'} options={[{ value: 'compact', label: t('Small') }, { value: 'default', label: t('Default') }, { value: 'comfortable', label: t('Large') }]} onChange={(v) => void save({ density: v as SettingsT['density'] })} />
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
    <Sec title={t('Bot chats')}>
      <SettingRow setting="appearance.bot-tool-calls" label={t('Show tool calls')} desc={t('Show the tools a Bot runs in Bot and Crew chats. Off keeps just the messages, files and approvals.')}>
        <Switch checked={settings.showBotToolCalls === true} label={t('Show tool calls in Bot chats')} onChange={(v) => void save({ showBotToolCalls: v })} />
      </SettingRow>
    </Sec>
    <Sec title={t('Bot replies')}>
      <SettingRow setting="chat.tool-call-filter" label={t('Tool calls to keep')} desc={t('With tool calls shown: keep every one, only the ones that failed (a call stays visible while it runs), or Zen: just your messages and the last reply of each turn. Applies to Bot chats and coding sessions; approvals, questions and errors always show. Turn tool calls off above to hide them all.')}>
        <Segmented<string> label={t('Tool calls to keep')} value={settings.toolCallFilter ?? 'all'} options={[{ value: 'all', label: t('All') }, { value: 'failures', label: t('Failures only') }, { value: 'zen', label: t('Zen') }]} onChange={(v) => void save({ toolCallFilter: v as SettingsT['toolCallFilter'] })} />
      </SettingRow>
      <SettingRow setting="chat.response-streaming" label={t('Response streaming')} desc={t('Wait shows a reply once it is finished. Paragraphs shows each finished paragraph or code block as it completes (Dev mode always shows the live text).')}>
        <Segmented<string> label={t('Response streaming')} value={settings.responseStreaming ?? 'full'} options={[{ value: 'full', label: t('Wait for full reply') }, { value: 'paragraph', label: t('Finished paragraphs') }]} onChange={(v) => void save({ responseStreaming: v as SettingsT['responseStreaming'] })} />
      </SettingRow>
    </Sec>
    <ScreenReaderSection save={save} />
    <Sec title={t('Composer')}>
      <SettingRow setting="chat.composer-controls" label={t('Message box')} desc={t('Simple keeps mode, model and context in the + menu, and shows one only when it needs a look. Full keeps all three under the text. Applies to Bot chats.')}>
        <Segmented<string> label={t('Message box')} value={settings.composerControls ?? 'simple'} options={[{ value: 'simple', label: t('Simple') }, { value: 'full', label: t('Full') }]} onChange={(v) => void save({ composerControls: v as SettingsT['composerControls'] })} />
      </SettingRow>
      <SettingRow setting="chat.send-shortcut" label={t('Send shortcut')} desc={t('Shift+Enter always adds a new line.')}>
        <Segmented<string> label={t('Send shortcut')} value={settings.sendShortcut ?? 'enter'} options={[{ value: 'enter', label: t('Enter') }, { value: 'modMultiline', label: t('⌘/Ctrl+Enter for multi-line') }, { value: 'mod', label: t('Always ⌘/Ctrl+Enter') }]} onChange={(v) => void save({ sendShortcut: v as SettingsT['sendShortcut'] })} />
      </SettingRow>
      <SettingRow setting="chat.follow-up" label={t('Follow-ups while a reply runs')} desc={t('Steer hands a message you send to the running turn at its next step. Queue waits for the turn to finish. Applies to Enter; the buttons next to Send always say what they do.')}>
        <Segmented<string> label={t('Follow-ups while a reply runs')} value={settings.followUpDefault ?? 'steer'} options={[{ value: 'steer', label: t('Steer') }, { value: 'queue', label: t('Queue') }]} onChange={(v) => void save({ followUpDefault: v as SettingsT['followUpDefault'] })} />
      </SettingRow>
      <SettingRow setting="chat.subagent-click" label={t('Subagents and side chats')} desc={t("Where they open. In the side panel (default): a subagent's timeline and a side chat open as a tab beside the session. In the main view: a subagent expands in place and a side chat replaces the open view. ⌘/Ctrl-click or middle-click on a subagent does the other.")}>
        <Segmented<string> label={t('Subagents and side chats')} value={settings.subagentClick ?? 'tab'} options={[{ value: 'tab', label: t('Side panel') }, { value: 'main', label: t('Main view') }]} onChange={(v) => void save({ subagentClick: v as SettingsT['subagentClick'] })} />
      </SettingRow>
      <SettingRow setting="chat.resize-images" label={t('Resize images')} desc={t('Shrink attached images to 2000 px on the long edge. Off keeps the originals, up to 10 MB each.')}>
        <Switch checked={settings.resizeImages !== false} label={t('Resize images')} onChange={(v) => void save({ resizeImages: v })} />
      </SettingRow>
      <SettingRow setting="chat.slash-skills" label={t('Skills in the slash menu')} desc={t('Type / to see the Bot\'s installed skills next to the commands. Picking one writes a line asking the Bot to use it.')}>
        <Switch checked={settings.slashSkills !== false} label={t('Skills in the slash menu')} onChange={(v) => void save({ slashSkills: v })} />
      </SettingRow>
      <SettingRow setting="chat.hidden-skills" label={t('Hidden skills')} desc={t('Kept out of the $ and / menus, and hidden from Claude Code, Codex and your Bots. Remove a name to show the skill again.')}>
        <HiddenSkills hidden={settings.disabledSkills ?? []} save={(next) => void save({ disabledSkills: next })} />
      </SettingRow>
      <SettingRow setting="chat.open-last-message" label={t('Open chats at your last message')} desc={t('A chat opens with your last message at the top instead of at the newest reply.')}>
        <Switch checked={settings.openAtLastMessage === true} label={t('Open chats at your last message')} onChange={(v) => void save({ openAtLastMessage: v })} />
      </SettingRow>
      <SettingRow setting="chat.rich-composer" label={t('Rich text composer')} desc={t('The message box shows Markdown as you type: bold, lists, quotes, headings and code blocks (with a language picker) look styled, and the markers show where the caret is. Shift+Enter continues a list or quote, Tab nests it. The agent still receives the exact Markdown. Off is the plain box.')}>
        <Switch checked={settings.richComposer === true} label={t('Rich text composer')} onChange={(v) => void save({ richComposer: v })} />
      </SettingRow>
      <SettingRow setting="chat.large-paste" label={t('Attach large pastes')} desc={t('A paste of 32 KiB or more becomes a text file instead of filling the box. ⌘/Ctrl+Shift+V pastes it inline.')}>
        <Switch checked={settings.largePasteAttach !== false} label={t('Attach large pastes')} onChange={(v) => void save({ largePasteAttach: v })} />
      </SettingRow>
      <SettingRow setting="chat.secret-paste" label={t('Protect pasted API keys')} desc={t('A pasted API key becomes a chip you save to the vault; the message carries a reference, not the key. ⌘/Ctrl+Shift+V pastes it as text.')}>
        <Switch checked={settings.secretPasteGuard !== false} label={t('Protect pasted API keys')} onChange={(v) => void save({ secretPasteGuard: v })} />
      </SettingRow>
    </Sec>
    <Sec title={t('Coding sessions')}>
      <SettingRow setting="appearance.code-tool-calls" label={t('Show tool calls')} desc={t('Show the commands and edits a Claude Code or Codex session runs. Off keeps just the messages, files and approvals.')}>
        <Switch checked={settings.showCodeToolCalls !== false} label={t('Show tool calls in coding sessions')} onChange={(v) => void save({ showCodeToolCalls: v })} />
      </SettingRow>
      <SettingRow setting="appearance.code-theme" label={t('Coding session theme')} desc={t('Give coding sessions their own theme, whatever the rest of the app uses. Menus and dialogs keep the app theme.')}>
        <Select label={t('Coding session theme')} value={settings.codeTheme && themeById(settings.codeTheme).id === settings.codeTheme ? settings.codeTheme : ''} options={[{ value: '', label: t('Same as the app') }, ...[...THEMES, ...customThemeDefs()].map((d) => ({ value: d.id, label: d.label }))]} onChange={(v) => void save({ codeTheme: v })} />
      </SettingRow>
    </Sec>
    </>
  )
}

function Webhooks({ save }: { save: Save }) {
  const { settings, devMode } = useApp()
  return (
    <>
    <SettingRow setting="health.webhooks" label={t('Let other apps start routines')} desc={devMode ? t('Lets a routine be started by a web link (webhook).') : t('Lets another app start a routine by opening a private link.')}>
      <Switch checked={settings.allowWebhooks !== false} label={t('Let other apps start routines')} onChange={(v) => void save({ allowWebhooks: v })} />
    </SettingRow>
    <SettingRow setting="health.hold-webhooks" label={t('Replay held webhooks')} desc={t('Accepts webhooks that a relay you run kept while this computer was off, and runs them when it is back (a routine can skip old ones). Off by default. Needs a relay that Tabs does not provide; unverified.')}>
      <Switch checked={settings.holdWebhooks === true} label={t('Replay held webhooks')} onChange={(v) => void save({ holdWebhooks: v })} />
    </SettingRow>
    <SettingRow setting="health.gate-scripts" label={t('Gate scripts on routines')} desc={t('Lets a routine run a shell command before each timed run and skip the run when it fails. Off by default: the command runs on this computer. A line starting gate-message: is passed to the run; a line starting gate-state: comes back next time as TABS_GATE_STATE.')}>
      <Switch checked={settings.routineGateScripts === true} label={t('Gate scripts on routines')} onChange={(v) => void save({ routineGateScripts: v })} />
    </SettingRow>
    <SettingRow setting="health.agent-schedules" label={t('Let coding agents schedule tasks')} desc={t('Lets a coding session\'s agent create, list, run and delete scheduled tasks. Off by default: the tasks run unattended later.')}>
      <Switch checked={settings.agentSchedules === true} label={t('Let coding agents schedule tasks')} onChange={(v) => void save({ agentSchedules: v })} />
    </SettingRow>
    </>
  )
}

/** The on/off switch at the head of the Phone alerts card (the ntfy setup is the rest of the card). */
function PhoneAlertsSwitch({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="general.notifications" label={t('Notifications')} desc={PLAIN.notifyHint}>
      <Switch checked={settings.budget.ntfy} label={t('Notifications')} onChange={(v) => void save({ budget: { ...settings.budget, ntfy: v } })} />
    </SettingRow>
  )
}

const LOCAL_ZONE = localZone()
const ZONES: string[] = [...new Set([...((Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []), 'UTC', LOCAL_ZONE])].sort()


function PowerSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <SettingRow setting="general.keep-awake" label={t('Keep this Mac awake while work runs')} desc={t('Stops macOS suspending Tabs while a Bot or coding session is working. A closed lid still sleeps.')}>
        <Switch checked={settings.keepAwake !== false} label={t('Keep this Mac awake while work runs')} onChange={(v) => void save({ keepAwake: v })} />
      </SettingRow>
      <SettingRow setting="general.hold-to-quit" label={t('Warn before quitting')} desc={t('Off, ⌘Q quits at once. On, a single ⌘Q only shows a hint: hold it or press it twice to quit. The Quit menu item and the tray always quit at once.')}>
        <Switch checked={settings.warnBeforeQuit === true} label={t('Warn before quitting')} onChange={(v) => void save({ warnBeforeQuit: v })} />
      </SettingRow>
      {settings.warnBeforeQuit === true && (
        <SettingRow setting="general.quit-mode" label={t('Quit shortcut')} desc={t('Hold ⌘Q or press it twice (default), or press it twice only. Turn the switch above off to quit on one press.')}>
          <Segmented<string> label={t('Quit shortcut')} value={settings.quitMode ?? 'hold'} options={[{ value: 'hold', label: t('Hold or press twice') }, { value: 'double', label: t('Press twice') }]} onChange={(v) => void save({ quitMode: v as SettingsT['quitMode'] })} />
        </SettingRow>
      )}
      <SettingRow setting="general.power-profile" label={t('Power profile')} desc={t('Battery saver pauses background indexing, fetches, pull request checks and engine checks whenever the Mac is on battery, and checks three times less often. Performance checks twice as often and never pauses for battery.')}>
        <Segmented<string> label={t('Power profile')} value={settings.powerProfile ?? 'balanced'} options={[{ value: 'balanced', label: t('Balanced') }, { value: 'performance', label: t('Performance') }, { value: 'battery', label: t('Battery saver') }]} onChange={(v) => void save({ powerProfile: v as SettingsT['powerProfile'] })} />
      </SettingRow>
      <SettingRow setting="general.pause-locked" label={t('Pause background work when locked')} desc={t('Background indexing, fetches and engine checks wait while the screen is locked.')}>
        <Switch checked={settings.pauseWhenLocked !== false} label={t('Pause background work when locked')} onChange={(v) => void save({ pauseWhenLocked: v })} />
      </SettingRow>
      <SettingRow setting="general.pause-low-power" label={t('Pause background work in Low Power Mode')} desc={t('Background indexing, fetches and engine checks wait while macOS Low Power Mode is on.')}>
        <Switch checked={settings.pauseWhenLowPower !== false} label={t('Pause background work in Low Power Mode')} onChange={(v) => void save({ pauseWhenLowPower: v })} />
      </SettingRow>
      <SettingRow setting="general.power-check" label={t('Check power state every')} desc={t('How often Tabs reads whether the Mac is on battery, in Low Power Mode or locked, which the pauses above follow.')}>
        <Select label={t('Check power state every')} value={String(settings.powerCheckSeconds ?? 60)} options={[{ value: '15', label: t('Every 15 seconds') }, { value: '30', label: t('Every 30 seconds') }, { value: '60', label: t('Every minute (default)') }, { value: '120', label: t('Every 2 minutes') }, { value: '300', label: t('Every 5 minutes') }]} onChange={(v) => void save({ powerCheckSeconds: Number(v) as SettingsT['powerCheckSeconds'] })} />
      </SettingRow>
      <SettingRow setting="general.provider-check" label={t('Check coding engines every')} desc={t('How often Tabs re-checks each coding engine\'s command-line tool (sign-in, version, models) in the background. The power profile stretches or shortens it. Git fetches have their own interval in the coding settings.')}>
        <Select label={t('Check coding engines every')} value={String(settings.providerCheckMinutes ?? 5)} options={[1, 2, 5, 10, 30].map((m) => ({ value: String(m), label: m === 1 ? t('Every minute') : m === 5 ? t('Every 5 minutes (default)') : t('Every {v0} minutes', { v0: m }) }))} onChange={(v) => void save({ providerCheckMinutes: Number(v) as SettingsT['providerCheckMinutes'] })} />
      </SettingRow>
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

