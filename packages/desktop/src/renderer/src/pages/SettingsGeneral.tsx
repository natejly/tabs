import type { Settings as SettingsT } from '@boathouse/protocol'
import { useApp } from '../context'
import { isMac } from '../components/ShortcutList'
import { Combobox, Segmented, Switch } from '../ui'
import { localZone } from '../lib/timeFormat'
import { GroupRows, PageSections } from './blocks'
import { Sec, type PageProps, type Save } from './common'
import { LanguageTimeRows } from './SettingsDisplay'
import { GetStarted } from './SettingsGetStarted'
import { ResumeSetting, ServiceSetting } from './SettingsSafety'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

/** Settings > General: how Tabs runs on this computer. */
export function GeneralPage(props: PageProps) {
  return <PageSections page="general" {...props} own={[
    { order: 10, node: <Sec title={t('Language and time')}><LanguageTimeRows save={props.save} /><TimezoneRow save={props.save} /></Sec> },
    { order: 20, node: <Background {...props} /> },
    { order: 40, node: <Confirmations save={props.save} /> },
    { order: 50, node: <GetStarted /> },
    { order: 60, more: true, node: <Power save={props.save} /> },
  ]} />
}

/** Work that runs while you are away. Plugins add their own switches (group "background"). */
function Background({ save, devMode }: PageProps) {
  const { settings } = useApp()
  return (
    <Sec title={t('Background work')}>
      <SettingRow setting="general.keep-awake" label={t('Keep this Mac awake while work runs')} desc={t('So sleep does not stop a running Bot. A closed lid still sleeps.')}>
        <Switch checked={settings.keepAwake !== false} label={t('Keep this Mac awake while work runs')} onChange={(v) => void save({ keepAwake: v })} />
      </SettingRow>
      <GroupRows page="general" group="background" save={save} devMode={devMode} />
      <ResumeSetting /><ServiceSetting />
    </Sec>
  )
}

/** How much background work runs on battery or behind a lock screen. */
function Power({ save }: { save: Save }) {
  const { settings, instance } = useApp()
  // Screen lock and Low Power Mode are read by the server, and only on a Mac.
  const serverMac = instance?.platform ? instance.platform === 'darwin' : isMac()
  return (
    <Sec title={t('Power')}>
      <SettingRow setting="general.power-profile" label={t('Power profile')} desc={t('Battery saver does less background work.')}>
        <Segmented<string> label={t('Power profile')} value={settings.powerProfile ?? 'balanced'} options={[{ value: 'balanced', label: t('Balanced') }, { value: 'performance', label: t('Performance') }, { value: 'battery', label: t('Battery saver') }]} onChange={(v) => void save({ powerProfile: v as SettingsT['powerProfile'] })} />
      </SettingRow>
      {serverMac && <SettingRow setting="general.pause-locked" label={t('Pause background work when locked')} desc={t('Indexing and checks wait while the screen is locked.')}>
        <Switch checked={settings.pauseWhenLocked !== false} label={t('Pause background work when locked')} onChange={(v) => void save({ pauseWhenLocked: v })} />
      </SettingRow>}
      {serverMac && <SettingRow setting="general.pause-low-power" label={t('Pause background work in Low Power Mode')} desc={t('Indexing and checks wait while Low Power Mode is on.')}>
        <Switch checked={settings.pauseWhenLowPower !== false} label={t('Pause background work in Low Power Mode')} onChange={(v) => void save({ pauseWhenLowPower: v })} />
      </SettingRow>}
    </Sec>
  )
}

/** What asks first. */
function Confirmations({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <Sec title={t('Confirmations')}>
      <SettingRow setting="general.confirm-delete" label={t('Confirm before deleting')} desc={t('Ask before deleting a Bot or crew from the sidebar.')}>
        <Switch checked={settings.confirmDelete !== false} label={t('Confirm before deleting')} onChange={(v) => void save({ confirmDelete: v })} />
      </SettingRow>
      <SettingRow setting="general.confirm-unpin" label={t('Confirm before unpinning')} desc={t('Ask before something pinned is unpinned.')}>
        <Switch checked={settings.confirmUnpin === true} label={t('Confirm before unpinning')} onChange={(v) => void save({ confirmUnpin: v })} />
      </SettingRow>
      <SettingRow setting="general.confirm-archive" label={t('Confirm before archiving')} desc={t('Ask before archiving a session from the list.')}>
        <Switch checked={settings.confirmArchive === true} label={t('Confirm before archiving')} onChange={(v) => void save({ confirmArchive: v })} />
      </SettingRow>
      {isMac() && <SettingRow setting="general.hold-to-quit" label={t('Warn before quitting')} desc={t('What one press of ⌘Q does.')}>
        <Segmented<string> label={t('Warn before quitting')} value={settings.warnBeforeQuit === true ? settings.quitMode ?? 'hold' : 'off'} options={[{ value: 'off', label: t('Off') }, { value: 'hold', label: t('Hold or press twice') }, { value: 'double', label: t('Press twice') }]} onChange={(v) => void save(v === 'off' ? { warnBeforeQuit: false } : { warnBeforeQuit: true, quitMode: v as SettingsT['quitMode'] })} />
      </SettingRow>}
    </Sec>
  )
}

const LOCAL_ZONE = localZone()
const ZONES: string[] = [...new Set([...((Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []), 'UTC', LOCAL_ZONE])].sort()

function TimezoneRow({ save }: { save: Save }) {
  const { settings } = useApp()
  const auto = t('Automatic') // stored as '', follows the server's own zone
  return (
    <SettingRow setting="general.timezone" label={t('Timezone')} desc={t('Used for schedules, quiet hours and daily totals.')}>
      {(id) => (
        <Combobox id={id} label={t('Timezone')} value={settings.timezone || auto} options={[auto, ...ZONES]} onChange={(v) => save({ timezone: v === auto ? '' : v })} />
      )}
    </SettingRow>
  )
}
