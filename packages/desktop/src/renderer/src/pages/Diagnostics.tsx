import '../components/hostpressure.css'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { notifyError } from '../context'
import { Button, Select, askConfirm } from '../ui'
import { useViewActive } from '../components/KeepAlive'
import type { Diagnostics } from '../lib/hostPressure'
import { SettingRow } from './settingRow'
import { ErrorBanner, Sec, type Save } from './common'
import { OtlpExport } from './DiagnosticsOtlp'
import { ResourceMonitor, Spark } from './DiagnosticsResources'
import { t, localeTag } from '../../../shared/i18n'
import { clock } from '../lib/timeFormat'

const WINDOWS = [{ value: String(5 * 60_000), get label() { return t('Last 5 minutes') } }, { value: String(15 * 60_000), get label() { return t('Last 15 minutes') } }, { value: String(60 * 60_000), get label() { return t('Last hour') } }]
const mb = (n: number): string => (n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n} MB`)

const copy = (text: string) => { void navigator.clipboard?.writeText(text).catch(() => {}) }

/** Dev mode, Diagnostics: the server's live child processes (stop one), their CPU and memory over time, the latest and most common failures, and the logs folder. */
export function DiagnosticsPage({ save }: { save: Save }) {
  const [d, setD] = useState<Diagnostics | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [win, setWin] = useState(String(15 * 60_000))
  const active = useViewActive()
  const load = useCallback(() => { api.healthDiagnostics(Number(win)).then((x) => { setD(x); setErr(null) }).catch(setErr) }, [win])
  useEffect(() => {
    if (!active) return
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => clearInterval(t)
  }, [active, load])

  const signal = async (pid: number, sig: 'SIGINT' | 'SIGKILL', cmd: string) => {
    const ok = await askConfirm({ title: sig === 'SIGKILL' ? `Kill process ${pid}?` : `Interrupt process ${pid}?`, body: `${cmd.slice(0, 160)}\n\n${sig === 'SIGKILL' ? 'It is killed at once, with no chance to clean up.' : 'It gets Ctrl+C and may stop.'}`, confirmLabel: sig === 'SIGKILL' ? 'Kill' : 'Interrupt', danger: true })
    if (!ok) return
    try { await api.signalProcess(pid, sig) } catch (e) { notifyError(e) }
    load()
  }
  const reveal = () => { const f = d ? `${d.logsDir}/server.log` : ''; if (f && typeof window.desktop?.revealPath === 'function') void window.desktop.revealPath(f).catch(() => {}) }

  return (
    <>
      <ResourceMonitor />
      <Sec title={t('Child processes')} setting="diagnostics.processes" actions={<Button size="sm" onClick={load}>{t('Refresh')}</Button>}>
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        {d && !d.processes.length && <p className="hint">{t('The server has no child processes right now.')}</p>}
        {d && d.processes.length > 0 && (
          <table className="diag-table" aria-label={t('Child processes of the server')}>
            <thead><tr><th>{t('PID')}</th><th>{t('Command')}</th><th>{t('CPU')}</th><th>{t('Memory')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
            <tbody>
              {d.processes.map((p) => (
                <tr key={p.pid}>
                  <td className="tnum">{p.pid}</td>
                  <td><span className="truncate" style={{ paddingLeft: p.depth * 14, display: 'block', maxWidth: 360 }} title={p.command}>{p.command}</span></td>
                  <td className="tnum">{p.cpu}%</td>
                  <td className="tnum">{mb(p.rssMb)}</td>
                  <td>
                    <Button size="sm" variant="ghost" onClick={() => void signal(p.pid, 'SIGINT', p.command)}>{t('Interrupt')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => void signal(p.pid, 'SIGKILL', p.command)}>{t('Kill')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Sec>
      <Sec title={t('Process history')} setting="diagnostics.history">
        <SettingRow label={t('Window')}>
          <Select label={t('History window')} value={win} options={WINDOWS} onChange={setWin} />
        </SettingRow>
        {d && (
          <>
            <p className="hint">{t('CPU of the server and its children')}</p>
            <Spark values={d.history.map((h) => h.cpu)} label={t('CPU percent')} />
            <p className="hint">{t('Memory of the server and its children')}</p>
            <Spark values={d.history.map((h) => h.rssMb)} label={t('Memory in megabytes')} />
          </>
        )}
      </Sec>
      <Sec title={t('Failure summary')} setting="diagnostics.failures">
        {d && !d.failures.latest.length && <p className="hint">{t('No recent failures.')}</p>}
        {d && d.failures.common.length > 0 && (
          <>
            <p className="hint">{t('Most common')}</p>
            <ul className="list">{d.failures.common.map((f) => <li key={f.msg} className="list-item"><span className="badge">{f.n}×</span> {f.msg} <Button size="sm" variant="ghost" onClick={() => copy(f.msg)}>{t('Copy')}</Button></li>)}</ul>
          </>
        )}
        {d && d.failures.latest.length > 0 && (
          <>
            <p className="hint">{t('Latest')}</p>
            <ul className="list">{d.failures.latest.map((f) => <li key={f.ts + f.msg} className="list-item"><span className="hint">{clock(f.ts, { hour: 'numeric', minute: '2-digit', second: '2-digit' })} {f.surface}</span> {f.msg} <Button size="sm" variant="ghost" onClick={() => copy(`${f.ts} ${f.surface} ${f.msg}`)}>{t('Copy')}</Button></li>)}</ul>
          </>
        )}
      </Sec>
      <Sec title={t('Logs')} setting="diagnostics.logs">
        <SettingRow label={t('Open logs folder')} desc={d?.logsDir ?? t('The folder the server writes server.log to.')}>
          <Button disabled={!d || typeof window.desktop?.revealPath !== 'function'} onClick={reveal}>{t('Open logs folder')}</Button>
        </SettingRow>
      </Sec>
      <OtlpExport save={save} />
    </>
  )
}
