import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { SettingRow } from '../../pages/settingRow'
import { Select, type SelectOption } from '../../ui'
import { t } from '../../../../shared/i18n'

const RECENT = 'recent'

/** Settings > Browser > Bots' browser: which computer's app Bot tabs open on when several are connected to this server. A Bot's tabs stay on the computer they started on. */
export function BotTabsOn() {
  const { toast } = useApp()
  const [d, setD] = useState<Awaited<ReturnType<typeof api.browserDevices>> | null>(null)
  const load = useCallback(() => { api.browserDevices().then(setD).catch(() => setD(null)) }, [])
  useEffect(() => { load() }, [load])
  if (!d) return null
  const options: SelectOption[] = [
    { value: RECENT, label: t('Most recently used computer') },
    ...d.devices.map((x) => ({ value: x.id, label: x.name })),
    ...(d.preferred && !d.preferred.connected ? [{ value: d.preferred.id, label: `${d.preferred.name} (not connected)` }] : []),
  ]
  const change = (v: string) => { api.setBrowserDevice(v === RECENT ? null : v).then(load).catch((e) => { toast(errText(e)); load() }) }
  return (
    <div data-testid="bot-tabs-on">
      <SettingRow setting="general.browser-tabs-on" label={t('Bot tabs open on')} desc={t('Used when several computers run Tabs.')}>
        {() => <Select label={t('Bot tabs open on')} value={d.preferred?.id ?? RECENT} options={options} onChange={change} />}
      </SettingRow>
    </div>
  )
}
