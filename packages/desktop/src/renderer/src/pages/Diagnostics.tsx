import '../components/hostpressure.css'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { Button } from '../ui'
import { useViewActive } from '../components/KeepAlive'
import type { Diagnostics } from '../lib/hostPressure'
import { SettingRow } from './settingRow'
import { MoreBlocks, Sec, type Save } from './common'
import { OtlpExport } from './DiagnosticsOtlp'
import { Processes, ResourceMonitor, Timeline, useResources } from './DiagnosticsResources'
import { FailureAlerts, HealthSections } from './Health'
import { t } from '../../../shared/i18n'

/** Dev mode, Server & logs: health and errors, processes, the timeline and the logs folder; then `children` (plugin blocks); then "More" (monitoring, alerts, OpenTelemetry, `extra`). */
export function DiagnosticsPage({ save, extra, children }: { save: Save; extra?: ReactNode; children?: ReactNode }) {
  const res = useResources()
  const [logsDir, setLogsDir] = useState<string>()
  const active = useViewActive()
  const load = useCallback(() => { api.healthDiagnostics(5 * 60_000).then((x: Diagnostics) => setLogsDir(x.logsDir)).catch(() => {}) }, [])
  useEffect(() => { if (active) load() }, [active, load])
  const reveal = () => { if (logsDir && typeof window.desktop?.revealPath === 'function') void window.desktop.revealPath(`${logsDir}/server.log`).catch(() => {}) }

  return (
    <>
      <HealthSections />
      <Processes res={res} />
      <Timeline res={res} />
      <Sec title={t('Logs')} setting="diagnostics.logs">
        <SettingRow label={t('Open logs folder')} desc={logsDir ?? t('The folder the server writes server.log to.')}>
          <Button disabled={!logsDir || typeof window.desktop?.revealPath !== 'function'} onClick={reveal}>{t('Open logs folder')}</Button>
        </SettingRow>
      </Sec>
      {children}
      <MoreBlocks>
        <ResourceMonitor res={res} />
        <FailureAlerts save={save} />
        <OtlpExport save={save} />
        {extra}
      </MoreBlocks>
    </>
  )
}
