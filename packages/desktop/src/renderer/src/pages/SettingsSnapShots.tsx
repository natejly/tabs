import { DEFAULT_SNAPSHOT_SETTINGS, type SnapShotSettings } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../api'
import { Button, Select, Switch } from '../ui'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { ShortcutField } from './ShortcutField'
import { t } from '../../../shared/i18n'

const SOUNDS = [{ value: 'off', get label() { return t('Off') } }, { value: 'pop', get label() { return t('Soft pop') } }, { value: 'shutter', get label() { return t('Camera shutter') } }]

/** Settings > SnapShots (T3's own page): capture the frontmost window of another app into the draft. Device-local (main keeps it in settings.json), off by default. */
export function SnapShotRows() {
  const api = window.desktop?.snapShot
  const [s, setS] = useState<SnapShotSettings | null>(null)
  const [perms, setPerms] = useState<{ screen: boolean; accessibility: boolean } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const refresh = useCallback(() => { void api?.permissions().then(setPerms).catch(() => {}) }, [api])
  useEffect(() => { void api?.getSettings().then(setS).catch(() => {}); refresh() }, [api, refresh])
  useEffect(() => { window.addEventListener('focus', refresh); return () => window.removeEventListener('focus', refresh) }, [refresh])
  if (!api || !s) return null
  const save = async (patch: Partial<SnapShotSettings>) => {
    setErr(null)
    const r = await api.setSettings(patch).catch((e) => ({ ok: false as const, error: errText(e), settings: s }))
    setS(r.settings)
    if (!r.ok) setErr(r.error)
  }
  const mac = /Mac/i.test(navigator.platform)
  return (
    <>
      <SettingRow setting="shortcuts.snapshot" label={t('SnapShots')} desc={t('A shortcut captures the frontmost window of another app and puts it in the open draft. Off until you turn it on.')}>
        {() => <Switch checked={s.enabled} label={t('SnapShots')} onChange={(v) => void save({ enabled: v })} />}
      </SettingRow>
      {s.enabled && (
        <>
          <SettingRow setting="shortcuts.snapshot-key" label={t('SnapShots shortcut')} desc={t('A key with at least one modifier. Esc while recording resets it.')}>
            {(id) => <ShortcutField id={id} ariaLabel="SnapShots shortcut" value={s.shortcut} defaultValue={DEFAULT_SNAPSHOT_SETTINGS.shortcut} onChange={(a) => void save({ shortcut: a })} />}
          </SettingRow>
          <SettingRow setting="shortcuts.snapshot-text" label={t('Include app text')} desc={t('Also attaches the window\'s text and controls as a file, read through Accessibility. Apps that expose nothing attach the image only.')}>
            {() => <Switch checked={s.includeText} label={t('Include app text')} onChange={(v) => void save({ includeText: v })} />}
          </SettingRow>
          <SettingRow setting="shortcuts.snapshot-sound" label={t('SnapShot sound')}>
            {(id) => <Select id={id} label={t('SnapShot sound')} value={s.sound} options={SOUNDS} onChange={(v) => void save({ sound: v as SnapShotSettings['sound'] })} />}
          </SettingRow>
          <SettingRow setting="shortcuts.snapshot-flash" label={t('Screen flash')} desc={t('A brief white flash over the captured window.')}>
            {() => <Switch checked={s.flash} label={t('Screen flash')} onChange={(v) => void save({ flash: v })} />}
          </SettingRow>
          <SettingRow setting="shortcuts.snapshot-animation" label={t('Fly into the composer')} desc={t('The capture shrinks toward the draft. Skipped when the system asks for reduced motion.')}>
            {() => <Switch checked={s.animation} label={t('Fly into the composer')} onChange={(v) => void save({ animation: v })} />}
          </SettingRow>
          {mac && perms && (
            <SettingRow setting="shortcuts.snapshot-perms" label={t('SnapShot permissions')} desc={`Screen Recording: ${perms.screen ? 'allowed' : 'not allowed'}. Accessibility (for app text): ${perms.accessibility ? 'allowed' : 'not allowed'}. A small helper opens beside System Settings to guide you.`}>
              {() => (
                <>
                  {!perms.screen && <Button type="button" onClick={() => void window.desktop.openPrivacyPane('screen')}>{t('Allow Screen Recording')}</Button>}
                  {!perms.accessibility && <Button type="button" onClick={() => void window.desktop.openPrivacyPane('accessibility')}>{t('Allow Accessibility')}</Button>}
                  <Button type="button" variant="ghost" onClick={() => void api.capture().then((r) => { if (!r.ok) setErr(r.error) })}>{t('Try it now')}</Button>
                </>
              )}
            </SettingRow>
          )}
        </>
      )}
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}

/** The SnapShots page: the rows above on a page of their own, as T3 has it. Needs the Mac helper, so other systems get one line saying so. */
export function SnapShotsPage() {
  return <Sec title={t('SnapShots')}>{window.desktop?.snapShot ? <SnapShotRows /> : <SettingRow label={t('SnapShots')} desc={t('SnapShots capture another app\'s window on macOS. They are not available on this system.')} />}</Sec>
}
