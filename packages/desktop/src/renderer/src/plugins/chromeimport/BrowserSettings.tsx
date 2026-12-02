import { SEARCH_ENGINES, type ChromeLogin, type Settings as SettingsT, type SitePermissions, type SitePermKind } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { notifyError, useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { SettingRow } from '../../pages/settingRow'
import { Select, Switch, type SelectOption } from '../../ui'
import { KIND_LABEL } from '../../../../shared/sitePermLabels'
import { BotTabsOn } from '../boathouse-browser/BotTabsOn'
import { ChromeImportSheet } from './ChromeImportSheet'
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
  const loadShares = useCallback(() => { api.chromeGrantsAll().then((r) => setShares(r.filter((g) => (g.source === 'web-tab' || g.source === 'chrome') && g.status === 'active'))).catch(() => setShares([])) }, [])
  useEffect(() => { loadShares() }, [loadShares])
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
      <BotTabsOn />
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
        <h3>Shared with Bots</h3>
        {shares.length === 0
          ? <p className="hint">Nothing right now. Bots browse in their own browser and never touch yours. When you hand a page to a Bot with your login for that one site, it is listed here and you can stop sharing any time.</p>
          : shares.map((g) => (
            <div key={g.id} className="bset-row"><div><strong>{g.agentName}</strong><span className="hint">Your login for {g.site} · shared {formatRelative(g.importedAt, Date.now())}</span></div><Button type="button" aria-label={`Revoke ${g.agentName}'s login for ${g.site}`} onClick={() => void revoke(g)} variant="danger" size="sm">Revoke</Button></div>
          ))}
        <p className="hint">{STAYS_LOCAL}</p>
      </div>
      {sheet && <ChromeImportSheet onClose={() => { setSheet(false); d.reload() }} />}
    </div>
  )
}
