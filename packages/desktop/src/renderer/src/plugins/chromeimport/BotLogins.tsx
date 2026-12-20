import type { BotLogin } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { Button } from '../../ui'
import { Combobox, type SelectOption } from '../../ui/index'
import { BotBackendPick } from '../boathouse-browser/BotBackendPick'
import { t } from '../../../../shared/i18n'
import './chromeimport.css'

type Site = { site: string; from: 'tab' | 'chrome'; cookies: number }
const SOURCE: Record<BotLogin['source'], string> = { copied: 'Copied from your Chrome', 'web-tab': 'Tabs browser', chrome: 'Chrome', 'box-signin': 'Signed in on its computer', always: 'Not shared right now' }

/** The Bot's Details > Logins: the sites it may use your login on, with where from, when and Always, a Revoke per site, and "Share a login…" over the sites you are signed in to. Names and counts only; no cookie value reaches this window. */
export function BotLogins({ agentId }: { agentId?: string }) {
  const { toast } = useApp()
  const [rows, setRows] = useState<BotLogin[] | null>(null)
  const [sites, setSites] = useState<Site[] | null>(null)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState('')
  const load = useCallback(() => { if (agentId) api.botLogins(agentId).then((r) => setRows(r.logins)).catch(() => setRows(null)) }, [agentId])
  useEffect(() => { setRows(null); setPicking(false); load() }, [load])
  if (!agentId || rows === null) return null
  const open = async () => {
    setPicking(true); setSites(null)
    try { setSites((await api.botLoginSites(agentId)).sites) } catch (e) { setSites([]); toast(errText(e)) }
  }
  const share = async (site: string) => {
    setBusy(site)
    try { await api.botLoginShare(agentId, site); toast(`This Bot can now use your ${site} login`); setPicking(false) } catch (e) { toast(errText(e)) }
    setBusy(''); load()
  }
  const revoke = async (l: BotLogin) => {
    setBusy(l.site)
    try { const r = await api.botLoginRevoke(agentId, l.site); toast(r.status === 'pending' ? `Your ${l.site} login will be removed when the Bot's browser is back` : `This Bot no longer has your ${l.site} login`) } catch (e) { toast(errText(e)) }
    setBusy(''); load()
  }
  const options: SelectOption[] = (sites ?? []).map((s) => ({ value: s.site, label: s.site, group: s.from === 'tab' ? 'Tabs browser' : 'Chrome' }))
  return (
    <section className="pane-section" aria-label={t('Logins')} data-testid="bot-logins">
      <BotBackendPick agentId={agentId} />
      <div className="row gap"><h3 className="pane-title grow">{t('Logins')}</h3>{!picking && <Button size="sm" variant="secondary" onClick={() => void open()}>{t('Share a login…')}</Button>}</div>
      {rows.length === 0 && !picking && <p className="hint">{t('None yet. The Bot asks before it uses one of your logins, or you can share one here.')}</p>}
      {rows.map((l) => (
        <div key={l.site} className="bset-row" data-testid={`bot-login-${l.site}`}>
          <div><strong>{l.site}{l.always && <span className="hint"> {t(' · Always')}</span>}</strong>
            <span className="hint">{SOURCE[l.source]}{l.importedAt ? ` · shared ${formatRelative(l.importedAt, Date.now())}` : ''}</span></div>
          <Button type="button" size="sm" variant="danger" loading={busy === l.site} aria-label={`Revoke ${l.site}`} onClick={() => void revoke(l)}>{t('Revoke')}</Button>
        </div>
      ))}
      {picking && (
        <div className="bset-block">
          <Combobox label={t('Site to share')} value="" options={options} placeholder={sites === null ? t('Looking…') : options.length ? t('Search the sites you are signed in to') : t('No signed-in sites found')} disabled={sites === null || !!busy} onChange={(v) => void share(v)} />
          <p className="hint">{t('Only that site’s cookies are shared, never your passwords. Sites that can move money are not listed. Chrome may ask for Keychain access.')}</p>
          <div className="bset-act"><Button size="sm" variant="ghost" onClick={() => setPicking(false)}>{t('Cancel')}</Button></div>
        </div>
      )}
    </section>
  )
}
