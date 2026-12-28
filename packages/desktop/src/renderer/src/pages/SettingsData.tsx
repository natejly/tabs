import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { Button, Switch } from '../ui'
import { GroupRows, PageSections } from './blocks'
import { Sec, type PageProps } from './common'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

const fmt = (n: number): string => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(0, Math.round(n / 1024))} KB`)

/** Settings > Backup & storage: copies of your data (plugins' sections, first), then what is kept on disk. */
export function DataPage(props: PageProps) {
  return <PageSections page="data" {...props} own={[
    { order: 50, node: <Sec title={t('Storage')}><DatabaseRow /><GroupRows page="data" group="storage" {...props} /></Sec> },
    { order: 60, node: <Sec title={t('Kept files')}><OldToolsRow /><GroupRows page="data" group="kept" {...props} /></Sec> },
  ]} />
}

/** Free space inside the database file and a button that gives it back (`tabs doctor --fix`). */
function DatabaseRow() {
  const [s, setS] = useState<Awaited<ReturnType<typeof api.dbStorage>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => { void api.dbStorage().then(setS).catch(() => {}) }, [])
  useEffect(load, [load])
  if (!s) return null
  const reclaim = async () => { setBusy(true); setMsg(null); try { const r = await api.dbReclaim(); setMsg(`${fmt(r.reclaimedBytes)} given back.`) } catch (e) { setMsg(errText(e)) } finally { setBusy(false); load() } }
  return (
    <SettingRow setting="about.database" label={t('Database space')} desc={msg ?? `${fmt(s.bytes)} used, ${fmt(s.reclaimableBytes)} can be freed. Tabs pauses while it does.`}>
      {() => <Button type="button" disabled={busy || s.reclaimableBytes === 0} onClick={() => void reclaim()}>{busy ? t('Compacting…') : t('Reclaim')}</Button>}
    </SettingRow>
  )
}

/** Old tool output of coding sessions. */
function OldToolsRow() {
  const { settings, patchSettings } = useApp()
  return (
    <SettingRow setting="about.old-tools" label={t('Delete old tool calls')} desc={t('After 1 GB, drop tool output from sessions idle 30 days.')}>
      {() => <Switch label={t('Delete old tool calls')} checked={settings.codeDeleteOldTools} onChange={(v) => void patchSettings({ codeDeleteOldTools: v })} />}
    </SettingRow>
  )
}
