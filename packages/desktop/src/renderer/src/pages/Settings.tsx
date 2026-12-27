import { DEFAULT_SETTINGS, SETTINGS_PAGE_LABELS, defaultsDiff, resetPatch } from '@boathouse/protocol'
import { useEffect, useState, type FC, type KeyboardEvent } from 'react'
import { errText } from '../api'
import { notifyError, useApp } from '../context'
import { Banner, Dialog, Button, askConfirm } from '../ui'
import { Icon, type IconName } from '../components/icons'
import { ADVANCED_PAGES, SETTINGS_GROUPS, SETTINGS_PAGES, currentSettingsPage, visibleSettingsPages, type SettingsPage } from '../lib/nav'
import { shownError } from '../lib/visibility'
import { isManaged, useManaged } from '../lib/managed'
import { AppearancePage } from '../components/appearance/AppearancePage'
import { PluginSettings } from '../components/PluginSurfaces'
import { Apps } from './Apps'
import { PageSections, pageBlocks } from './blocks'
import type { PageProps, Save } from './common'
import { AboutPage } from './SettingsAbout'
import { AdvancedPage, BackendsPage, EnginesDevPage, ModelsPage, TuningPage } from './SettingsAdvanced'
import { ChatPage } from './SettingsChat'
import { CodingPage } from './SettingsCoding'
import { DataPage } from './SettingsData'
import { GeneralPage } from './SettingsGeneral'
import { LabsPage } from './SettingsLabs'
import { NotificationsPage } from './SettingsNotifications'
import { SafetyPage } from './SettingsSafety'
import { SettingsSearch } from './SettingsSearch'
import { ShortcutsPage } from './SettingsShortcuts'
import { SnapShotsPage } from './SettingsSnapShots'
import { ServerPage } from './Diagnostics'
import { UpdateReady } from './UpdateReady'
import { Usage } from './Usage'
import { t } from '../../../shared/i18n'

/** Core owns the page list, labels and order; plugins only add blocks to a page. */
const ICONS: Record<SettingsPage, IconName> = {
  general: 'settings', notifications: 'bell', appearance: 'pick', chat: 'chat', browser: 'globe', backends: 'laptop', models: 'sparkle', coding: 'terminal', 'coding/sessions': 'chat', 'coding/git': 'branch', 'coding/view': 'filediff', usage: 'activity', safety: 'lock', connections: 'apps', shortcuts: 'key', voice: 'mic', snapshots: 'image', archive: 'folder', data: 'download', advanced: 'tool', labs: 'asterisk', about: 'info',
  'advanced/tuning': 'activity', 'advanced/engines': 'terminal', 'advanced/server': 'globe',
}
const CORE_PAGES = Object.fromEntries(SETTINGS_PAGES.map((id) => [id, { label: SETTINGS_PAGE_LABELS[id], icon: ICONS[id] }])) as Record<SettingsPage, { label: string; icon: IconName }>

// nav.ts SETTINGS_PAGES owns tab order.
const PAGES: { id: SettingsPage; label: string; icon: IconName }[] = SETTINGS_PAGES.map((id) => ({ id, ...CORE_PAGES[id] }))

/** A page made only of what plugins add. */
const blocksOnly = (page: SettingsPage): FC<PageProps> => (props) => <PageSections page={page} {...props} />
/** The pages core lays out itself; every other page is `blocksOnly`. A page is composed in its own file, never here. */
const OWN: Partial<Record<SettingsPage, FC<PageProps>>> = {
  general: GeneralPage, notifications: NotificationsPage, appearance: AppearancePage, chat: ChatPage,
  browser: (props) => <PageSections page="browser" {...props} own={[{ order: 10, node: <PluginSettings place="browser" /> }]} />,
  models: ModelsPage, safety: SafetyPage, usage: Usage, coding: CodingPage,
  connections: (props) => <Apps view="connections" blocks={pageBlocks('connections', props)} />,
  backends: BackendsPage, shortcuts: ShortcutsPage, snapshots: SnapShotsPage, data: DataPage, advanced: AdvancedPage, labs: LabsPage, about: AboutPage,
  'advanced/tuning': TuningPage, 'advanced/engines': EnginesDevPage, 'advanced/server': ServerPage,
}
const VIEW = Object.fromEntries(SETTINGS_PAGES.map((id) => [id, OWN[id] ?? blocksOnly(id)])) as Record<SettingsPage, FC<PageProps>>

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
  const { patchSettings, devMode, setDevMode, page, setPage, setView } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const allowed = visibleSettingsPages(devMode)
  const pages = PAGES.filter((p) => allowed.includes(p.id))
  const managed = useManaged()
  const cur = currentSettingsPage(page, pages.map((p) => p.id))
  // A link (a health notice, the daily digest) can ask for a Dev mode page while Dev mode is off: say so instead of landing on General in silence.
  const hidden = !devMode && ADVANCED_PAGES.includes(page)

  // Keyboard users start inside Settings, on the current page's nav item. Esc (in the Dialog) closes it; a field, menu or dialog that wants Esc keeps it.
  useEffect(() => { document.querySelector<HTMLElement>('.set-nav [role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }) }, [])
  // A page opened from search or a link shows its nav item, also in a short window.
  useEffect(() => { document.querySelector('.set-nav [role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [cur])

  /** Autosave: every change is sent as it is made (context applies it immediately); on failure show the error. patchSettings re-reads the server's settings when a write fails, so the page shows what was saved. No write-back of the old values: a reply lost to a reload or a dropped connection may mean the write did land, and the write-back would revert it. */
  const save: Save = async (patch) => {
    setErr(null)
    try { await patchSettings(patch) } catch (e) { setErr(errText(e)) }
  }
  const Page = VIEW[cur]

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
          {hidden && <Banner kind="info" onDismiss={() => setPage('general')} retryLabel={t('Turn on Dev mode')} onRetry={() => void setDevMode(true).catch((e) => setErr(errText(e)))}>{t('{page} is only shown in Dev mode.', { page: t(CORE_PAGES[page].label) })}</Banner>}
          <UpdateReady />
          <Page key={cur} save={save} devMode={devMode} />
        </div>
      </div>
      </div>
    </div>
    </Dialog>
  )
}
