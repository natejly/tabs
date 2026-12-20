import { useState } from 'react'
import { MAX_PROFILES } from '../../../../shared/webProfiles'
import { notifyError, useApp } from '../../context'
import { useWebProfiles } from '../../lib/webProfiles'
import { askConfirm, Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/**
 * Settings > Browser > Profiles (T3's browser profiles): Default and Private are built in; named profiles each keep their own cookies and storage. A tab keeps its profile for
 * life, Bots and hand-off only ever work with Default. The list lives in desktop main (main/webProfiles.ts).
 */
export function ProfilesBlock() {
  const { toast } = useApp()
  const api = window.desktop?.webProfiles
  const p = useWebProfiles()
  const [name, setName] = useState('')
  if (!api) return null
  const run = (f: Promise<{ ok: boolean; error?: string }>, done?: string) => void f.then((r) => { if (!r.ok) toast(r.error ?? 'That did not work'); else if (done) toast(done) }).catch(notifyError)
  const clear = async (id: string, label: string) => {
    if (await askConfirm({ title: `Clear ${label}'s cookies and data?`, body: 'Signs you out of every site in this profile and clears its cache. Open tabs in it keep their pages until reloaded.', confirmLabel: t('Clear'), danger: true })) run(api.clear(id), `Cleared ${label}`)
  }
  const remove = async (id: string, label: string) => {
    if (await askConfirm({ title: `Remove ${label}?`, body: 'Its cookies and data are deleted. Tabs in it fall back to the Default profile.', confirmLabel: t('Remove'), danger: true })) run(api.remove(id), `Removed ${label}`)
  }
  const add = () => { const n = name.trim(); if (!n) return; void api.add(n).then((r) => { if (r.ok) setName(''); else toast(r.error) }).catch(notifyError) }
  const row = (id: string, label: string, custom: boolean) => (
    <div key={id} className="bset-row" data-testid={`profile-${id}`}>
      <div>
        {custom
          ? <input aria-label={`Name of ${label}`} defaultValue={label} key={label} maxLength={40} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== label) run(api.rename(id, v)); else e.target.value = label }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          : <strong>{label}</strong>}
        <span className="hint">{p.def === id ? t('New tabs open here') : custom ? t('Own cookies and storage') : t('Your main profile, the one Bots work with')}</span>
      </div>
      <div className="bset-act">
        {p.def !== id && <Button type="button" size="sm" aria-label={`Open new tabs in ${label}`} onClick={() => run(api.setDefault(id))}>{t('Set as default')}</Button>}
        <Button type="button" size="sm" aria-label={`Clear cookies and data for ${label}`} onClick={() => void clear(id, label)}>{t('Clear cookies')}</Button>
        {custom && <Button type="button" size="sm" variant="danger" aria-label={`Remove ${label}`} onClick={() => void remove(id, label)}>{t('Remove')}</Button>}
      </div>
    </div>
  )
  return (
    <div className="bset-block" data-setting="general.browser-profiles">
      <h3>{t('Profiles')}</h3>
      <p className="hint">{t('Each profile has its own logins and cookies, so you can be signed in to two accounts at once. A tab keeps the profile it opened in. Right-click the + in the tab strip to open a tab in one. Bots and Hand to a Bot only use the Default profile.')}</p>
      {row('default', 'Default', false)}
      {p.list.map((x) => row(x.id, x.name, true))}
      <div className="bset-row"><div><strong>{t('Private')}</strong><span className="hint">{t('Nothing is kept: it is gone when Tabs quits. ⌘⌥⇧N opens a private window.')}</span></div></div>
      <div className="bset-act">
        <input aria-label={t('New profile name')} placeholder={t('Profile name')} value={name} maxLength={40} disabled={p.list.length >= MAX_PROFILES} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <Button type="button" size="sm" disabled={!name.trim() || p.list.length >= MAX_PROFILES} onClick={add}>{t('Add profile')}</Button>
      </div>
    </div>
  )
}
