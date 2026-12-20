import { isSensitiveSite, SEARCH_ENGINES, type ChromeLogin, type DownloadPrefs, type CopiedLogin, type Settings as SettingsT, type SitePermissions, type SitePermKind } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { notifyError, useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { SettingRow } from '../../pages/settingRow'
import { Select, Switch, type SelectOption } from '../../ui'
import { ZOOM_PERCENTS } from '../../../../shared/webZoom'
import { DEVICES } from '../../../../shared/devices'
import { KIND_LABEL } from '../../../../shared/sitePermLabels'
import { BotTabsOn } from '../boathouse-browser/BotTabsOn'
import { ChromeImportSheet } from './ChromeImportSheet'
import { ProfilesBlock } from './ProfilesBlock'
import { CopyLoginsSheet } from './CopyLoginsSheet'
import { fmt, STAYS_LOCAL } from './ownerLib'
import { useOwnerData } from './OwnerImport'
import './chromeimport.css'
import { Button } from '../../ui'

const MORE = 8
const SITE_CHOICES: SelectOption[] = [{ value: 'allow', label: 'Allow' }, { value: 'block', label: 'Block' }, { value: 'ask', label: 'Ask' }]

/** Settings > Browser: Boathouse as the owner's own browser. What was imported, what is kept (site and username only for passwords), and which Bots hold a login for one site. */
export function BrowserSettings() {
  const { settings, patchSettings, toast } = useApp()
  const d = useOwnerData()
  const [sheet, setSheet] = useState(false)
  const [shares, setShares] = useState<ChromeLogin[]>([])
  const [copied, setCopied] = useState<CopiedLogin[]>([])
  const [copying, setCopying] = useState<{ agentId: string; site: string } | 'new' | null>(null)
  const loadShares = useCallback(() => { api.chromeGrantsAll().then((r) => setShares(r.filter((g) => (g.source === 'web-tab' || g.source === 'chrome') && g.status === 'active'))).catch(() => setShares([])) }, [])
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
    <div className="bset">
      <SettingRow setting="general.search-engine" label="Search engine" desc="Used for words typed in the address bar and the Open box.">
        {(id) => (
          <select id={id} value={settings.searchEngine ?? 'google'} onChange={(e) => void patchSettings({ searchEngine: e.target.value as SettingsT['searchEngine'] }).catch(notifyError)}>
            {SEARCH_ENGINES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        )}
      </SettingRow>
      {settings.searchEngine === 'custom' && (
        <SettingRow setting="general.search-template" label="Custom search address" desc="Where words typed in the address bar go. Use %s for the search words, for example https://example.com/search?q=%s.">
          {(id) => <input id={id} type="text" key={settings.searchTemplate} defaultValue={settings.searchTemplate ?? ''} placeholder="https://example.com/search?q=%s" spellCheck={false}
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== (settings.searchTemplate ?? '')) void patchSettings({ searchTemplate: v }).catch((err) => { e.target.value = settings.searchTemplate ?? ''; notifyError(err) }) }} />}
        </SettingRow>
      )}
      <SettingRow setting="general.search-suggestions" label="Search suggestions" desc="Ask your search engine for suggestions as you type in the address bar. This sends what you type to that engine. Off by default.">
        {(id) => <Switch id={id} checked={settings.searchSuggestions === true} onChange={(on) => void patchSettings({ searchSuggestions: on }).catch(notifyError)} label="Search suggestions" />}
      </SettingRow>
      <SettingRow setting="general.show-home-button" label="Show home button" desc="Put a Home button between Reload and the address bar of every Browser tab. It opens the home page below, or a new tab when none is set.">
        {(id) => <Switch id={id} checked={settings.showHomeButton === true} onChange={(on) => void patchSettings({ showHomeButton: on }).catch(notifyError)} label="Show home button" />}
      </SettingRow>
      {settings.showHomeButton === true && (
        <SettingRow setting="general.homepage" label="Home page" desc="The address Home opens in the same tab. Leave empty for the New tab page.">
          {(id) => <input id={id} type="text" key={settings.homepage} defaultValue={settings.homepage ?? ''} placeholder="https://example.com" spellCheck={false}
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== (settings.homepage ?? '')) void patchSettings({ homepage: v }).catch((err) => { e.target.value = settings.homepage ?? ''; notifyError(err) }) }} />}
        </SettingRow>
      )}
      <SettingRow setting="general.show-full-urls" label="Always show full URLs" desc="Keep the whole address, with https:// and the path, in the address bar. Off shows the site name only until you click it.">
        {(id) => <Switch id={id} checked={settings.showFullUrls === true} onChange={(on) => void patchSettings({ showFullUrls: on }).catch(notifyError)} label="Always show full URLs" />}
      </SettingRow>
      <SettingRow setting="general.auto-float-preview" label="Auto-show floating preview" desc="A page a Bot opens floats over the chat as a small player you can drag and resize, and hiding the Stage floats its front browser tab. Off keeps pages in the Stage.">
        {(id) => <Switch id={id} checked={settings.autoFloatPreview === true} onChange={(on) => void patchSettings({ autoFloatPreview: on }).catch(notifyError)} label="Auto-show floating preview" />}
      </SettingRow>
      <SettingRow setting="general.show-bookmarks-bar" label="Always show bookmarks bar" desc="Keep your bookmarks bar under the address bar of every Browser tab. Off shows it on the New tab page only. Cmd+Shift+B toggles it from a Browser tab.">
        {(id) => <Switch id={id} checked={settings.showBookmarksBar === true} onChange={(on) => void patchSettings({ showBookmarksBar: on }).catch(notifyError)} label="Always show bookmarks bar" />}
      </SettingRow>
      <SettingRow setting="general.browser-zoom" label="Default page zoom" desc="How large Browser tab pages open. Zooming a site with the keys or the address bar keeps that site's own level.">
        {(id) => (
          <select id={id} value={settings.browserZoom ?? 100} onChange={(e) => void patchSettings({ browserZoom: Number(e.target.value) }).catch(notifyError)}>
            {ZOOM_PERCENTS.map((p) => <option key={p} value={p}>{p}%</option>)}
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.browser-recording-fps" label="Screen recording frame rate" desc="How smooth a recording of a Browser tab is: hold Shift and click Capture screenshot in the tab menu, or choose Record screen. Saved as MP4 (WebM where MP4 is not available), up to 50 MiB.">
        {(id) => (
          <select id={id} value={settings.browserRecordingFps ?? 30} onChange={(e) => void patchSettings({ browserRecordingFps: Number(e.target.value) === 60 ? 60 : 30 }).catch(notifyError)}>
            <option value={30}>30 frames per second</option>
            <option value={60}>60 frames per second</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.browser-recording-overlays" label="Show keys and clicks in recordings" desc="Draw the keys you press and where you click on your own recordings. Nothing typed in a password field is ever drawn. A Bot's recording always shows its cursor.">
        {(id) => <Switch id={id} checked={settings.browserRecordingOverlays === true} onChange={(on) => void patchSettings({ browserRecordingOverlays: on }).catch(notifyError)} label="Show keys and clicks in recordings" />}
      </SettingRow>
      <SettingRow setting="general.browser-device" label="Default device size" desc="What a new Browser tab's device toolbar starts as. Fill leaves the page at the size of the tab.">
        {(id) => (
          <select id={id} value={settings.browserDevice ?? 'fill'} onChange={(e) => void patchSettings({ browserDevice: e.target.value }).catch(notifyError)}>
            <option value="fill">Fill (no device toolbar)</option>
            {DEVICES.map((d) => <option key={d.name} value={d.name}>{d.name} ({d.w} × {d.h})</option>)}
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.browser-appearance" label="Default page appearance" desc="The colour scheme pages see in a new Browser tab (prefers-color-scheme). The tab menu can change it for one tab.">
        {(id) => (
          <select id={id} value={settings.browserAppearance ?? 'system'} onChange={(e) => void patchSettings({ browserAppearance: e.target.value as SettingsT['browserAppearance'] }).catch(notifyError)}>
            <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.browser-artifacts-days" label="Keep page captures for" desc="Screenshots saved from a Browser tab are deleted after this long, checked each time you capture one.">
        {(id) => (
          <select id={id} value={settings.browserArtifactsAfterDays ?? 30} onChange={(e) => void patchSettings({ browserArtifactsAfterDays: Number(e.target.value) }).catch(notifyError)}>
            {[1, 7, 14, 30, 90, 365].map((n) => <option key={n} value={n}>{n === 1 ? '1 day' : `${n} days`}</option>)}
          </select>
        )}
      </SettingRow>
      <SettingRow setting="general.open-links-in" label="Open links in" desc="Where a link in chat or a terminal opens. Alt-click or middle-click uses the other one. Links from other apps always open as a Browser tab.">
        {(id) => (
          <select id={id} value={settings.openLinksIn ?? 'tab'} onChange={(e) => void patchSettings({ openLinksIn: e.target.value as SettingsT['openLinksIn'] }).catch(notifyError)}>
            <option value="tab">A Browser tab</option>
            <option value="system">The system browser</option>
          </select>
        )}
      </SettingRow>
      <DefaultBrowserRow />
      <PasskeysRow />
      <BotTabsOn />
      <ProfilesBlock />
      <div className="bset-block">
        <h3>Import from Chrome</h3>
        <p className="hint">Brings your own Chrome browsing into Tabs. Bots never get it: it stays on this Mac, in this app. macOS will ask for Keychain access to Chrome&rsquo;s data (cookies and passwords).</p>
        {d.imported && s ? (
          <>
            <div className="bset-tiles">
              {[[s.sites, 'sites signed in'], [s.passwords, 'passwords'], [s.bookmarks, 'bookmarks'], [s.history, 'pages of history']].map(([n, l]) => <div key={l as string}><strong>{fmt(n as number)}</strong><span>{l}</span></div>)}
            </div>
            <p className="hint">Last import: {formatRelative(s.importedAt, Date.now())}.</p>
            <div className="bset-act">
              <Button type="button" disabled={!d.available} onClick={() => setSheet(true)} size="sm">Import again</Button>
              <Button type="button" onClick={() => void d.removeAll().then(loadShares)} variant="danger" size="sm">Remove imported data</Button>
            </div>
          </>
        ) : (
          <>
            <p className="hint">Nothing imported yet.</p>
            <div className="bset-act"><Button type="button" disabled={!d.available} onClick={() => setSheet(true)} size="sm">Import from Chrome…</Button></div>
          </>
        )}
      </div>
      <div className="bset-block" data-setting="general.browser-passwords">
        <h3>Saved passwords</h3>
        <Switch checked={autofill} onChange={changeAutofill} label="Autofill passwords" showLabel />
        <p className="hint">A page with a saved login for its exact address fills in for you, or offers a picker when you have several. Banks and other sensitive sites always wait for your click. Bots never see passwords.</p>
        <p className="hint">{rows.length ? 'This list shows the site and username only.' : 'None saved yet.'}</p>
        {rows.map((l) => (
          <div key={l.id} className="bset-row"><div><strong>{l.host}</strong><span className="hint">{l.username || 'No username'}</span></div><Button type="button" aria-label={`Remove password for ${l.host}`} onClick={() => void d.removeLogin(l)} variant="danger" size="sm">Remove</Button></div>
        ))}
        {d.logins.length > MORE && <p className="hint">And {fmt(d.logins.length - MORE)} more.</p>}
      </div>
      <div className="bset-block" data-setting="general.browser-history">
        <h3>Browsing history</h3>
        <p className="hint">{s && s.history > 0 ? `${fmt(s.history)} pages kept on this Mac, used for address suggestions.` : '0 pages. Pages you visit here are kept on this Mac for address suggestions.'}</p>
        <div className="bset-act"><Button type="button" disabled={!s || s.history === 0} onClick={() => void d.clearHistory()} size="sm">Clear browsing history</Button></div>
      </div>
      {window.desktop?.downloads && (
        <div className="bset-block" data-setting="general.browser-downloads">
          <h3>Downloads</h3>
          <Switch checked={dl.ask} onChange={(on) => dlAct(window.desktop.downloads?.setAsk(on))} label="Ask where to save each file" showLabel />
          <p className="hint">{dl.ask ? 'A Save panel opens for every download.' : 'Files go to your Downloads folder, with (1), (2) added to a name already taken.'} Press &#8984;&#8679;J for the full list.</p>
          {dl.alwaysOpen.length === 0
            ? <p className="hint">No file type opens by itself. Use a download&rsquo;s menu, &ldquo;Always open files of this type&rdquo;, to add one.</p>
            : dl.alwaysOpen.map((x) => (
              <div key={x} className="bset-row"><div><strong>.{x}</strong><span className="hint">Opens when the download finishes</span></div><Button type="button" aria-label={`Stop opening .${x} files by themselves`} onClick={() => dlAct(window.desktop.downloads?.forgetType(x))} size="sm">Remove</Button></div>
            ))}
        </div>
      )}
      <div className="bset-block" data-setting="general.browser-sites">
        <h3>Site permissions</h3>
        {siteRows.length === 0
          ? <p className="hint">None yet. When a site asks to use your camera, microphone, location, notifications or clipboard, your answer is kept here.</p>
          : siteRows.map(([origin, perms]) => (
            <div key={origin} className="bset-row bset-site">
              <div><strong>{origin}</strong>
                <div className="bset-site-perms">
                  {(Object.entries(perms) as [SitePermKind, string][]).map(([kind, v]) => (
                    <label key={kind} className="bset-site-perm"><span className="hint">{KIND_LABEL[kind]}</span><Select label={`${KIND_LABEL[kind]} for ${origin}`} value={v} options={SITE_CHOICES} onChange={(x) => setSite(origin, kind, x)} /></label>
                  ))}
                </div>
              </div>
              <Button type="button" variant="danger" size="sm" aria-label={`Forget ${origin}`} onClick={() => forgetSite(origin)}>Remove</Button>
            </div>
          ))}
        <p className="hint">Bots never keep a site permission: a camera, microphone or location request from a Bot&rsquo;s page asks you in that Bot&rsquo;s chat every time.</p>
      </div>
      <div className="bset-block" data-setting="general.browser-shared">
        <h3>Logins for Bots</h3>
        <p className="hint">Bots browse in their own browser and never touch yours. Copy the logins you choose from your Chrome to a Bot (or to every Bot) when it works in the cloud, or hand it a page with your login. Nothing is copied unless you click.</p>
        <div className="bset-act">
          <Button type="button" size="sm" disabled={!window.desktop?.botLogins} onClick={() => setCopying('new')}>Copy logins from my Chrome…</Button>
          <Button type="button" size="sm" variant="danger" disabled={copied.length === 0 && shares.length === 0} onClick={() => void signOutAll()}>Sign out everywhere</Button>
        </div>
        {copied.map((g) => (
          <div key={`${g.agentId}:${g.site}`} className="bset-row" data-testid={`copied-${g.site}`}><div><strong>{g.agentName}</strong><span className="hint">{g.site} · copied {formatRelative(g.copiedAt, Date.now())}{g.expired ? ' · expired' : g.expiresAt ? ` · expires ${formatRelative(g.expiresAt, Date.now())}` : ''}{g.passwords ? ` · ${g.passwords} saved password${g.passwords === 1 ? '' : 's'}` : ''}</span></div>
            <div className="bset-act"><Button type="button" size="sm" aria-label={`Refresh ${g.agentName}'s login for ${g.site}`} onClick={() => void refresh(g)}>Refresh</Button><Button type="button" size="sm" variant="danger" aria-label={`Sign ${g.agentName} out of ${g.site}`} onClick={() => void signOut(g)}>Sign the Bot out</Button></div></div>
        ))}
        {shares.length === 0 && copied.length === 0
          ? <p className="hint">Nothing right now.</p>
          : shares.map((g) => (
            <div key={g.id} className="bset-row"><div><strong>{g.agentName}</strong><span className="hint">Your login for {g.site} · shared {formatRelative(g.importedAt, Date.now())}</span></div><Button type="button" aria-label={`Revoke ${g.agentName}'s login for ${g.site}`} onClick={() => void revoke(g)} variant="danger" size="sm">Revoke</Button></div>
          ))}
        <p className="hint">{STAYS_LOCAL}</p>
      </div>
      {copying && <CopyLoginsSheet onClose={() => setCopying(null)} onDone={loadCopied} {...(copying === 'new' ? {} : { preset: copying })} />}
      {sheet && <ChromeImportSheet onClose={() => { setSheet(false); d.reload() }} />}
    </div>
  )
}

/** Tabs as the macOS default web browser: links and HTML files from other apps open as a Browser tab. macOS asks to confirm. Hidden where the app cannot offer it. */
function DefaultBrowserRow() {
  const api = window.desktop.defaultBrowser
  const { toast } = useApp()
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => { void api?.isDefault().then(setOn).catch(() => setOn(null)) }, [api])
  if (!api || on === null) return null
  return (
    <SettingRow setting="general.default-browser" label="Default web browser" desc={on ? 'Tabs is your default browser. Links from other apps open as a Browser tab on your open chat.' : 'Make Tabs the browser that opens links from other apps and local HTML files. macOS asks you to confirm. Pick another browser in System Settings to undo.'}>
      {() => on ? <span className="hint">On</span> : <Button type="button" size="sm" onClick={() => void api.setDefault().then(() => api.isDefault()).then((v) => { setOn(v); if (!v) toast('Choose Tabs in the macOS prompt, or in System Settings > Desktop & Dock') }).catch(() => toast('Could not ask macOS'))}>Make default</Button>}
    </SettingRow>
  )
}

const PASSKEY_WORDS = { available: 'Available: this Mac can use Touch ID for passkeys.', unavailable: 'Not available. Passkeys with Touch ID need a signed build of Tabs; a security key may still work.', unsupported: 'This page cannot use passkeys.', 'no-tab': 'Open a Browser tab on an https site, then check.' } as const
/** Whether pages in Browser tabs can sign in with a passkey. Unverified on a signed build: the answer is the page's own (WebAuthn availability), nothing is created. */
function PasskeysRow() {
  const web = window.desktop?.web
  const [res, setRes] = useState<keyof typeof PASSKEY_WORDS | null>(null)
  if (!web?.passkeyStatus) return null
  return (
    <SettingRow setting="general.passkeys" label="Passkeys" desc={res ? PASSKEY_WORDS[res] : 'Check whether sites in Browser tabs can sign in with a passkey (Touch ID). Unverified until a signed build.'}>
      {() => <Button type="button" size="sm" onClick={() => void web.passkeyStatus().then(setRes).catch(() => setRes('unavailable'))}>Check</Button>}
    </SettingRow>
  )
}
