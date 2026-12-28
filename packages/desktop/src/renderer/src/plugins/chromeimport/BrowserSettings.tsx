import { isSensitiveSite, MEMORY_SAVER_MINUTES, SEARCH_ENGINES, type ChromeLogin, type DownloadPrefs, type CopiedLogin, type Settings as SettingsT, type SitePermissions, type SitePermKind } from '@tabs/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { notifyError, useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { SettingRow } from '../../pages/settingRow'
import { MoreBlocks, Sec } from '../../pages/common'
import { isMac } from '../../components/ShortcutList'
import { Select, Switch, type SelectOption } from '../../ui'
import { ZOOM_PERCENTS } from '../../../../shared/webZoom'
import { DEVICES } from '../../../../shared/devices'
import { KIND_LABEL } from '../../../../shared/sitePermLabels'
import { BotsBrowser, BotsBrowserMore } from '../boathouse-browser/BrowserView'
import { ChromeImportSheet } from './ChromeImportSheet'
import { ProfilesBlock } from './ProfilesBlock'
import { CopyLoginsSheet } from './CopyLoginsSheet'
import { listed, unlistedBots } from './lib'
import { fmt, LINUX } from './ownerLib'
import { useOwnerData } from './OwnerImport'
import './chromeimport.css'
import { Button } from '../../ui'
import { PasskeysRow } from './Passkeys'
import { t } from '../../../../shared/i18n'

const MORE = 8
const SITE_CHOICES: SelectOption[] = [{ value: 'allow', get label() { return t('Allow') } }, { value: 'block', get label() { return t('Block') } }, { value: 'ask', get label() { return t('Ask') } }]

/** Settings > Browser: Tabs as the owner's own browser. What was imported, what is kept (site and username only for passwords), and which Bots hold a login for one site. */
export function BrowserSettings() {
  const { settings, patchSettings, toast } = useApp()
  const d = useOwnerData()
  const [sheet, setSheet] = useState(false)
  const [shares, setShares] = useState<ChromeLogin[]>([])
  const [unlisted, setUnlisted] = useState<string[]>([])
  const [copied, setCopied] = useState<CopiedLogin[]>([])
  const [copying, setCopying] = useState<{ agentId: string; site: string } | 'new' | null>(null)
  const loadShares = useCallback(() => { api.chromeGrantsAll().then((r) => { setShares(r.filter(listed)); setUnlisted(unlistedBots(r)) }).catch(() => { setShares([]); setUnlisted([]) }) }, [])
  const loadCopied = useCallback(() => { api.copiedLogins().then((r) => setCopied(r.logins)).catch(() => setCopied([])) }, [])
  useEffect(() => { loadShares(); loadCopied() }, [loadShares, loadCopied])
  const signOut = async (g: CopiedLogin) => {
    try { const r = await api.copiedSignOut(g.agentId, g.site); toast(r.status === 'pending' ? `${g.agentName} will be signed out of ${g.site} when its browser is back` : `${g.agentName} is signed out of ${g.site}`) } catch (e) { toast(errText(e)) }
    loadCopied(); loadShares()
  }
  const signOutAll = async () => {
    try { const r = await api.signOutEverywhere(); toast(r.sites ? `Signed ${r.bots} Bot${r.bots === 1 ? '' : 's'} out of ${r.sites} site${r.sites === 1 ? '' : 's'}` : 'No Bot holds a login') } catch (e) { toast(errText(e)) }
    loadCopied(); loadShares()
  }
  /** Refresh copies the same site again from this computer; a site that can move money asks for its name again, so it goes through the sheet. */
  const refresh = async (g: CopiedLogin) => {
    if (isSensitiveSite(g.site)) return setCopying({ agentId: g.agentId, site: g.site })
    const r = await window.desktop?.botLogins?.copy({ agentIds: [g.agentId], sites: [g.site], passwords: g.passwords > 0, confirmed: [] }).catch((e) => ({ ok: false as const, error: errText(e), copied: [] }))
    toast(r?.ok ? `Refreshed ${g.site} for ${g.agentName}` : r?.error ?? 'Not refreshed')
    loadCopied()
  }
  const revoke = async (g: ChromeLogin) => {
    try { const r = await api.chromeRevoke(g.id); toast(r.status === 'pending' ? `Your login for ${g.site} will be removed when ${g.agentName}\u2019s browser is back` : `${g.agentName} no longer has your login for ${g.site}`) } catch (e) { toast(errText(e)) }
    loadShares()
  }
  const [sites, setSites] = useState<SitePermissions>({})
  useEffect(() => { void window.desktop?.web?.sitePermissions.get().then(setSites).catch(() => setSites({})) }, [])
  const setSite = (origin: string, kind: SitePermKind, v: string) => void window.desktop?.web?.sitePermissions.set(origin, kind, v as 'allow' | 'block' | 'ask').then(setSites).catch(notifyError)
  const forgetSite = (origin: string) => void window.desktop?.web?.sitePermissions.forget(origin).then(setSites).catch(notifyError)
  const [autofill, setAutofill] = useState(true)
  useEffect(() => { void window.desktop?.chromeOwner?.autofill.enabled().then(setAutofill).catch(() => {}) }, [])
  const changeAutofill = (on: boolean) => { setAutofill(on); void window.desktop?.chromeOwner?.autofill.setEnabled(on).catch((e) => { setAutofill(!on); notifyError(e) }) }
  const [dl, setDl] = useState<DownloadPrefs>({ ask: false, alwaysOpen: [] })
  useEffect(() => { void window.desktop?.downloads?.prefs().then(setDl).catch(() => {}) }, [])
  const dlAct = (f: Promise<DownloadPrefs> | undefined) => void f?.then(setDl).catch(notifyError)
  const siteRows = Object.entries(sites)
  const s = d.status
  const rows = d.logins.slice(0, MORE)
  return (
    <>
      <Sec title={t('Search and pages')} setting="general.browser">
      <SettingRow setting="general.search-engine" label={t('Search engine')} desc={t('For words typed in the address bar.')}>
        {(id) => (
          <select id={id} value={settings.searchEngine ?? 'google'} onChange={(e) => void patchSettings({ searchEngine: e.target.value as SettingsT['searchEngine'] }).catch(notifyError)}>
            {SEARCH_ENGINES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        )}
      </SettingRow>
      {settings.searchEngine === 'custom' && (
        <SettingRow setting="general.search-template" label={t('Custom search address')} desc={t('Use %s for the search words.')}>
          {(id) => <input id={id} type="text" key={settings.searchTemplate} defaultValue={settings.searchTemplate ?? ''} placeholder={t('https://example.com/search?q=%s')} spellCheck={false}
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== (settings.searchTemplate ?? '')) void patchSettings({ searchTemplate: v }).catch((err) => { e.target.value = settings.searchTemplate ?? ''; notifyError(err) }) }} />}
        </SettingRow>
      )}
      {isMac() && <DefaultBrowserRow />}
      <SettingRow setting="general.open-links-in" label={t('Open links in')} desc={t('Alt-click uses the other one.')}>
        {(id) => (
          <select id={id} value={settings.openLinksIn ?? 'tab'} onChange={(e) => void patchSettings({ openLinksIn: e.target.value as SettingsT['openLinksIn'] }).catch(notifyError)}>
            <option value="tab">{t('A Browser tab')}</option>
            <option value="system">{t('The system browser')}</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.agent-pages" label={t('Show pages agents open')} desc={t('Where a page a Bot opens appears.')}>
        {() => <Select label={t('Show pages agents open')} value={settings.agentPages ?? 'beside'} options={[{ value: 'beside', label: t('Beside') }, { value: 'floating', label: t('Floating') }, { value: 'off', label: t("Don't show") }]} onChange={(v) => void patchSettings({ agentPages: v as SettingsT['agentPages'] }).catch(notifyError)} />}
      </SettingRow>
      <SettingRow setting="general.auto-float-preview" label={t('Float the page when the panel is hidden')} desc={t('Hiding the side panel keeps its page in a small window.')}>
        {(id) => <Switch id={id} checked={settings.autoFloatPreview === true} onChange={(on) => void patchSettings({ autoFloatPreview: on }).catch(notifyError)} label={t('Float the page when the panel is hidden')} />}
      </SettingRow>
      </Sec>
      <Sec title={t('Import from Chrome')}>
        <div className="bset bset-block" data-setting="general.browser-import">
        <p className="hint">{LINUX ? t('Stays on this computer; Bots never get it. Your keyring may ask to unlock.') : t('Stays on this computer; Bots never get it. macOS asks for Keychain access.')}</p>
        {d.imported && s ? (
          <>
            <div className="bset-tiles">
              {[[s.sites, 'sites signed in'], [s.passwords, 'passwords'], [s.bookmarks, 'bookmarks'], [s.history, 'pages of history']].map(([n, l]) => <div key={l as string}><strong>{fmt(n as number)}</strong><span>{l}</span></div>)}
            </div>
            <p className="hint">{t('Last import: {v0}.', { v0: formatRelative(s.importedAt, Date.now()) })}</p>
            <div className="bset-act">
              <Button type="button" disabled={!d.available} onClick={() => setSheet(true)} size="sm">{t('Import again')}</Button>
              <Button type="button" onClick={() => void d.removeAll().then(loadShares)} variant="danger" size="sm">{t('Remove imported data')}</Button>
            </div>
          </>
        ) : (
          <>
            <p className="hint">{t('Nothing imported yet.')}</p>
            <div className="bset-act"><Button type="button" disabled={!d.available} onClick={() => setSheet(true)} size="sm">{t('Import from Chrome…')}</Button></div>
          </>
        )}
        </div>
      </Sec>
      <Sec title={t('Passwords and passkeys')}>
        <SettingRow setting="general.browser-passwords" label={t('Autofill passwords')} desc={t('Fills saved logins. Banks wait for your click. Bots never see them.')}>
          <Switch checked={autofill} onChange={changeAutofill} label={t('Autofill passwords')} />
        </SettingRow>
        <div className="bset bset-block">
        <p className="hint">{rows.length ? t('This list shows the site and username only.') : t('No saved passwords yet.')}</p>
        {rows.map((l) => (
          <div key={l.id} className="bset-row"><div><strong>{l.host}</strong><span className="hint">{l.username || t('No username')}</span></div><Button type="button" aria-label={`Remove password for ${l.host}`} onClick={() => void d.removeLogin(l)} variant="danger" size="sm">{t('Remove')}</Button></div>
        ))}
        {d.logins.length > MORE && <p className="hint">{t('And {v0} more.', { v0: fmt(d.logins.length - MORE) })}</p>}
        </div>
        <PasskeysRow />
      </Sec>
      {window.desktop?.downloads && (
        <Sec title={t('Downloads')}>
          <SettingRow setting="general.browser-downloads" label={t('Ask where to save each file')} desc={dl.ask ? t('You pick a folder for each file.') : t('Files go to your Downloads folder.')}>
            <Switch checked={dl.ask} onChange={(on) => dlAct(window.desktop.downloads?.setAsk(on))} label={t('Ask where to save each file')} />
          </SettingRow>
          <div className="bset bset-block">
          {dl.alwaysOpen.length === 0
            ? <p className="hint">{t('No file type opens by itself. Use a download’s menu, “Always open files of this type”, to add one.')}</p>
            : dl.alwaysOpen.map((x) => (
              <div key={x} className="bset-row"><div><strong>.{x}</strong><span className="hint">{t('Opens when the download finishes')}</span></div><Button type="button" aria-label={`Stop opening .${x} files by themselves`} onClick={() => dlAct(window.desktop.downloads?.forgetType(x))} size="sm">{t('Remove')}</Button></div>
            ))}
          </div>
        </Sec>
      )}
      <Sec title={t('Site permissions')}>
        <div className="bset bset-block" data-setting="general.browser-sites">
        <p className="hint">{t("These are your own answers. A Bot's page asks in that Bot's chat every time.")}</p>
        {siteRows.length === 0
          ? <p className="hint">{t('None yet. When a site asks to use your camera, microphone, location, notifications or clipboard, your answer is kept here.')}</p>
          : siteRows.map(([origin, perms]) => (
            <div key={origin} className="bset-row bset-site">
              <div><strong>{origin}</strong>
                <div className="bset-site-perms">
                  {(Object.entries(perms) as [SitePermKind, string][]).map(([kind, v]) => (
                    <label key={kind} className="bset-site-perm"><span className="hint">{KIND_LABEL[kind]}</span><Select label={`${KIND_LABEL[kind]} for ${origin}`} value={v} options={SITE_CHOICES} onChange={(x) => setSite(origin, kind, x)} /></label>
                  ))}
                </div>
              </div>
              <Button type="button" variant="danger" size="sm" aria-label={`Forget ${origin}`} onClick={() => forgetSite(origin)}>{t('Remove')}</Button>
            </div>
          ))}
        </div>
      </Sec>
      <ProfilesBlock />
      <Sec title={t('Browsing history')}>
        <div className="bset bset-block" data-setting="general.browser-history">
        <p className="hint">{s && s.history > 0 ? `${fmt(s.history)} pages kept on this computer, used for address suggestions.` : t('0 pages. Pages you visit here are kept on this computer for address suggestions.')}</p>
        <div className="bset-act"><Button type="button" disabled={!s || s.history === 0} onClick={() => void d.clearHistory()} size="sm">{t('Clear browsing history')}</Button></div>
        </div>
      </Sec>
      <BotsBrowser />
      <MoreBlocks>
      <Sec title={t('Logins for Bots')}>
        <div className="bset bset-block" data-setting="general.browser-shared">
        <p className="hint">{t('Bots get a login only when you copy it or hand them a page.')}</p>
        <div className="bset-act">
          <Button type="button" size="sm" disabled={!window.desktop?.botLogins} onClick={() => setCopying('new')}>{t('Copy logins from my Chrome…')}</Button>
          <Button type="button" size="sm" variant="danger" disabled={!copied.length && !shares.length && !unlisted.length} onClick={() => void signOutAll()}>{t('Sign out everywhere')}</Button>
        </div>
        {copied.map((g) => (
          <div key={`${g.agentId}:${g.site}`} className="bset-row" data-testid={`copied-${g.site}`}><div><strong>{g.agentName}</strong><span className="hint">{t('{site} · copied {v1}{v2}{v3}', { site: g.site, v1: formatRelative(g.copiedAt, Date.now()), v2: g.expired ? ' · expired' : g.expiresAt ? ` · expires ${formatRelative(g.expiresAt, Date.now())}` : '', v3: g.passwords ? ` · ${g.passwords} saved password${g.passwords === 1 ? '' : 's'}` : '' })}</span></div>
            <div className="bset-act"><Button type="button" size="sm" aria-label={`Refresh ${g.agentName}'s login for ${g.site}`} onClick={() => void refresh(g)}>{t('Refresh')}</Button><Button type="button" size="sm" variant="danger" aria-label={`Sign ${g.agentName} out of ${g.site}`} onClick={() => void signOut(g)}>{t('Sign out')}</Button></div></div>
        ))}
        {shares.map((g) => (
          <div key={g.id} className="bset-row"><div><strong>{g.agentName}</strong><span className="hint">{t('Your login for {site} · shared {v1}', { site: g.site, v1: formatRelative(g.importedAt, Date.now()) })}</span></div><Button type="button" aria-label={`Sign ${g.agentName} out of ${g.site}`} onClick={() => void revoke(g)} variant="danger" size="sm">{t('Sign out')}</Button></div>
        ))}
        {unlisted.length > 0
          ? <p className="hint">{t('Not listed: other logins of {bots}, such as ones that stopped working. Sign out everywhere removes them too.', { bots: unlisted.join(', ') })}</p>
          : shares.length === 0 && copied.length === 0 && <p className="hint">{t('Nothing right now.')}</p>}
        </div>
      </Sec>
      <Sec title={t('Tabs and pages')}>
      <SettingRow setting="general.search-suggestions" label={t('Search suggestions')} desc={t('Sends what you type to your search engine.')}>
        {(id) => <Switch id={id} checked={settings.searchSuggestions === true} onChange={(on) => void patchSettings({ searchSuggestions: on }).catch(notifyError)} label={t('Search suggestions')} />}
      </SettingRow>
      <SettingRow setting="general.show-home-button" label={t('Show home button')} desc={t('Next to Reload in Browser tabs.')}>
        {(id) => <Switch id={id} checked={settings.showHomeButton === true} onChange={(on) => void patchSettings({ showHomeButton: on }).catch(notifyError)} label={t('Show home button')} />}
      </SettingRow>
      {settings.showHomeButton === true && (
        <SettingRow setting="general.homepage" label={t('Home page')} desc={t('Empty opens a new tab.')}>
          {(id) => <input id={id} type="text" key={settings.homepage} defaultValue={settings.homepage ?? ''} placeholder={t('https://example.com')} spellCheck={false}
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== (settings.homepage ?? '')) void patchSettings({ homepage: v }).catch((err) => { e.target.value = settings.homepage ?? ''; notifyError(err) }) }} />}
        </SettingRow>
      )}
      <SettingRow setting="general.show-full-urls" label={t('Always show full URLs')} desc={t('Show https:// and the whole path.')}>
        {(id) => <Switch id={id} checked={settings.showFullUrls === true} onChange={(on) => void patchSettings({ showFullUrls: on }).catch(notifyError)} label={t('Always show full URLs')} />}
      </SettingRow>
      <SettingRow setting="general.show-bookmarks-bar" label={t('Always show bookmarks bar')} desc={t('Off shows it on the New tab page only.')}>
        {(id) => <Switch id={id} checked={settings.showBookmarksBar === true} onChange={(on) => void patchSettings({ showBookmarksBar: on }).catch(notifyError)} label={t('Always show bookmarks bar')} />}
      </SettingRow>
      <SettingRow setting="general.memory-saver" label={t('Memory Saver')} desc={t('Frees tabs you have not used; they reload when opened.')}>
        {(id) => <Switch id={id} checked={settings.memorySaver !== false} onChange={(on) => void patchSettings({ memorySaver: on }).catch(notifyError)} label={t('Memory Saver')} />}
      </SettingRow>
      {settings.memorySaver !== false && (
        <SettingRow setting="general.memory-saver-minutes" label={t('Free up tabs after')} >
          {(id) => (
            <Select label={t('Free up tabs after')} value={String(settings.memorySaverMinutes ?? 120)} options={MEMORY_SAVER_MINUTES.map((m) => ({ value: String(m), label: m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours` }))} onChange={(v) => void patchSettings({ memorySaverMinutes: Number(v) }).catch(notifyError)} />
          )}
        </SettingRow>
      )}
      <SettingRow setting="general.browser-zoom" label={t('Default page zoom')} desc={t('A site you zoom keeps its own level.')}>
        {(id) => (
          <select id={id} value={settings.browserZoom ?? 100} onChange={(e) => void patchSettings({ browserZoom: Number(e.target.value) }).catch(notifyError)}>
            {ZOOM_PERCENTS.map((p) => <option key={p} value={p}>{p}%</option>)}
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.browser-device" label={t('Default device size')} >
        {(id) => (
          <select id={id} value={settings.browserDevice ?? 'fill'} onChange={(e) => void patchSettings({ browserDevice: e.target.value }).catch(notifyError)}>
            <option value="fill">{t('Fill (no device toolbar)')}</option>
            {DEVICES.map((d) => <option key={d.name} value={d.name}>{d.name} ({d.w} × {d.h})</option>)}
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.browser-appearance" label={t('Default page appearance')} desc={t('Light or dark, as pages see it.')}>
        {(id) => (
          <select id={id} value={settings.browserAppearance ?? 'system'} onChange={(e) => void patchSettings({ browserAppearance: e.target.value as SettingsT['browserAppearance'] }).catch(notifyError)}>
            <option value="system">{t('System')}</option><option value="light">{t('Light')}</option><option value="dark">{t('Dark')}</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.browser-recording-fps" label={t('Screen recording frame rate')} >
        {(id) => (
          <select id={id} value={settings.browserRecordingFps ?? 30} onChange={(e) => void patchSettings({ browserRecordingFps: Number(e.target.value) === 60 ? 60 : 30 }).catch(notifyError)}>
            <option value={30}>{t('30 frames per second')}</option>
            <option value={60}>{t('60 frames per second')}</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.browser-recording-overlays" label={t('Show keys and clicks in recordings')} desc={t('Password typing is never drawn.')}>
        {(id) => <Switch id={id} checked={settings.browserRecordingOverlays === true} onChange={(on) => void patchSettings({ browserRecordingOverlays: on }).catch(notifyError)} label={t('Show keys and clicks in recordings')} />}
      </SettingRow>
      </Sec>
      <BotsBrowserMore />
      </MoreBlocks>
      {copying && <CopyLoginsSheet onClose={() => setCopying(null)} onDone={loadCopied} {...(copying === 'new' ? {} : { preset: copying })} />}
      {sheet && <ChromeImportSheet onClose={() => { setSheet(false); d.reload() }} />}
    </>
  )
}

/** How long page screenshots and tab recordings stay (Settings > Backup & storage). They share one folder, so a Bot's recordings go with yours; a Bot's screenshots and logs are the server's (coding.retention). */
export function CapturesRow() {
  const { settings, patchSettings } = useApp()
  return (
    <SettingRow setting="general.browser-artifacts-days" label={t('Keep page captures and recordings for')} desc={t('Older page screenshots and tab recordings are deleted, a Bot\'s recordings too.')}>
      {(id) => (
        <select id={id} value={settings.browserArtifactsAfterDays ?? 30} onChange={(e) => void patchSettings({ browserArtifactsAfterDays: Number(e.target.value) }).catch(notifyError)}>
          {[1, 7, 14, 30, 90, 365].map((n) => <option key={n} value={n}>{n === 1 ? t('1 day') : `${n} days`}</option>)}
        </select>
      )}
    </SettingRow>
  )
}

/** Tabs as the macOS default web browser: links and HTML files from other apps open as a Browser tab. macOS asks to confirm. Mac only: on Linux it needs the installer's desktop file to claim http. */
function DefaultBrowserRow() {
  const api = window.desktop.defaultBrowser
  const { toast } = useApp()
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => { void api?.isDefault().then(setOn).catch(() => setOn(null)) }, [api])
  if (!api || on === null) return null
  return (
    <SettingRow setting="general.default-browser" label={t('Default web browser')} desc={on ? t('Links from other apps open in Tabs.') : t('Open links from other apps in Tabs.')}>
      {() => on ? <span className="hint">{t('On')}</span> : <Button type="button" size="sm" onClick={() => void api.setDefault().then(() => api.isDefault()).then((v) => { setOn(v); if (!v) toast(isMac() ? t('Choose Tabs in the macOS prompt, or in System Settings > Desktop & Dock') : t('Choose Tabs as the web browser in your system settings.')) }).catch(() => toast(t('Could not set the default browser')))}>{t('Make default')}</Button>}
    </SettingRow>
  )
}
