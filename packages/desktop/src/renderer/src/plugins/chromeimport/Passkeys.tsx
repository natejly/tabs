import type { PasskeyInfo, PasskeyStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { t } from '../../../../shared/i18n'
import { notifyError } from '../../context'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Dialog, askConfirm } from '../../ui'

/** Settings > Browser > Passkeys: the ones Tabs keeps for the owner's Browser tabs (main/passkeys.ts), and the PIN that unlocks them where there is no Touch ID. */
export function PasskeysRow() {
  const api = window.desktop?.passkeys
  const [list, setList] = useState<PasskeyInfo[]>([])
  const [st, setSt] = useState<PasskeyStatus | null>(null)
  const [pin, setPin] = useState(false)
  const load = useCallback(() => { if (api) void Promise.all([api.list(), api.status()]).then(([l, s]) => { setList(l); setSt(s) }).catch(notifyError) }, [api])
  useEffect(() => { load(); return api?.onEnd(() => setTimeout(load, 300)) }, [load, api]) // a passkey made while Settings is open shows up
  if (!api || !st) return null
  const remove = async (k: PasskeyInfo) => {
    if (!(await askConfirm({ title: t('Remove the passkey for {site}?', { site: k.site }), body: t('You can no longer sign in to {name} with it, and it cannot be brought back. Check you have another way in first.', { name: k.name || k.site }), confirmLabel: t('Remove'), danger: true }))) return
    await api.remove(k.id).then(load).catch(notifyError)
  }
  return (
    <>
      <SettingRow setting="general.passkeys" label={t('Passkeys')} desc={st.ok ? (st.unlock === 'touchid' ? t('Sites can save new ones here. Touch ID unlocks them.') : t('Sites can save new ones here. Your PIN unlocks them.')) : t('Not available: Tabs cannot reach this computer\'s keychain.')}>
        {() => st.unlock === 'pin' && st.pinSet ? <Button size="sm" onClick={() => setPin(true)}>{t('Change PIN')}</Button> : null}
      </SettingRow>
      {list.map((k) => (
        <SettingRow key={k.id} label={k.site} desc={k.name}>
          <Button size="sm" aria-label={t('Remove the passkey for {site}', { site: k.site })} onClick={() => void remove(k)}>{t('Remove')}</Button>
        </SettingRow>
      ))}
      {st.weak && list.length > 0 && <Banner kind="warn">{t('This computer has no keyring, so saved passkeys are only lightly protected.')}</Banner>}
      {pin && <ChangePin onClose={() => setPin(false)} />}
    </>
  )
}

function ChangePin({ onClose }: { onClose(): void }) {
  const [v, setV] = useState({ old: '', next: '', again: '' })
  const [err, setErr] = useState('')
  const save = async () => {
    if (v.next !== v.again) return setErr(t('The two PINs are not the same.'))
    const wrong = await window.desktop.passkeys!.changePin(v.old, v.next).catch((e: unknown) => (e instanceof Error ? e.message : String(e)))
    if (wrong) setErr(t(wrong)); else onClose()
  }
  const field = (k: keyof typeof v, label: string) => <label className="field"><span>{label}</span><input type="password" autoComplete="off" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>
  return (
    <Dialog size="sm" title={t('Change your passkey PIN')} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!v.old || !v.next || !v.again} onClick={() => void save()}>{t('Change PIN')}</Button></>}>
      <form className="stack gap" onSubmit={(e) => { e.preventDefault(); void save() }}>
        {field('old', t('Current PIN'))}{field('next', t('New PIN'))}{field('again', t('PIN again'))}
        {err && <Banner kind="error">{err}</Banner>}
        <input type="submit" hidden />
      </form>
    </Dialog>
  )
}
