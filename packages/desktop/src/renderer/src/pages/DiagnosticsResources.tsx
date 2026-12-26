import { useCallback, useEffect, useState } from 'react'
import type { HostSignals } from '@boathouse/protocol'
import { api } from '../api'
import { notifyError } from '../context'
import { Button, Select, askConfirm } from '../ui'
import { useViewActive } from '../components/KeepAlive'
import { bytesText, groupByCategory, mbText, rateText, type Resources } from '../lib/resources'
import { SettingRow } from './settingRow'
import { ErrorBanner, Sec } from './common'
import { t, tn, localeTag } from '../../../shared/i18n'
import { clock } from '../lib/timeFormat'

const WINDOWS = [{ value: String(5 * 60_000), get label() { return t('Last 5 minutes') } }, { value: String(15 * 60_000), get label() { return t('Last 15 minutes') } }, { value: String(60 * 60_000), get label() { return t('Last hour') } }]

/** A line over `values`, scaled to its own max. */
export function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <p className="hint">{t('Collecting samples (one every 30 seconds)…')}</p>
  const max = Math.max(...values, 1)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 200},${38 - (v / max) * 36}`).join(' ')
  return <svg role="img" aria-label={`${label}, highest ${Math.round(max)}`} viewBox="0 0 200 40" width="100%" height="40" preserveAspectRatio="none"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>
}

const THERMAL: Record<HostSignals['thermal'], string> = { unknown: 'Not reported', nominal: 'Normal', fair: 'Fair', serious: 'Serious (throttling)', critical: 'Critical (throttling hard)' }
const IDLE: Record<HostSignals['idle'], string> = { active: 'In use', idle: 'Idle', locked: 'Locked', unknown: 'Not reported' }

/** The resource monitor's readings and the desktop's host signals, re-read every 5 s while the page is open. `recheck` takes a new reading now. */
export function useResources() {
  const [d, setD] = useState<Resources | null>(null)
  const [sig, setSig] = useState<HostSignals | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [win, setWin] = useState(String(15 * 60_000))
  const active = useViewActive()
  const load = useCallback(() => {
    api.healthResources(Number(win)).then((x) => { setD(x); setErr(null) }).catch(setErr)
    if (typeof window.desktop?.hostSignals === 'function') window.desktop.hostSignals().then(setSig).catch(() => {})
  }, [win])
  useEffect(() => {
    if (!active) return
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => clearInterval(t)
  }, [active, load])
  const recheck = () => { api.healthResourcesRetry().then(load).catch(notifyError) }
  return { d, sig, err, win, setWin, load, recheck, clear: () => setErr(null) }
}
type Reading = ReturnType<typeof useResources>

/** The one process list, by kind. The server's own children can be interrupted or killed here. */
export function Processes({ res }: { res: Reading }) {
  const { d, err, load, recheck, clear } = res
  const groups = d?.latest ? groupByCategory(d.latest.tree) : []
  const signal = async (pid: number, sig: 'SIGINT' | 'SIGKILL', cmd: string) => {
    const ok = await askConfirm({ title: sig === 'SIGKILL' ? `Kill process ${pid}?` : `Interrupt process ${pid}?`, body: `${cmd.slice(0, 160)}\n\n${sig === 'SIGKILL' ? 'It is killed at once, with no chance to clean up.' : 'It gets Ctrl+C and may stop.'}`, confirmLabel: sig === 'SIGKILL' ? 'Kill' : 'Interrupt', danger: true })
    if (!ok) return
    try { await api.signalProcess(pid, sig) } catch (e) { notifyError(e) }
    recheck()
  }
  return (
    <Sec title={t('Processes')} setting="diagnostics.tree" actions={<Button size="sm" onClick={recheck}>{t('Refresh')}</Button>}>
      <ErrorBanner error={err} onRetry={load} onDismiss={clear} />
      {d && !groups.length && <p className="hint">{t('No processes read yet.')}</p>}
      {groups.length > 0 && (
        <table className="diag-table" aria-label={t('Processes by category')}>
          <thead><tr><th>{t('PID')}</th><th>{t('Command')}</th><th>{t('CPU')}</th><th>{t('Memory')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
          <tbody>
            {groups.map((g) => [
              <tr key={g.category}><th colSpan={2} scope="colgroup">{d!.labels[g.category]} ({g.rows.length})</th><th className="tnum">{g.cpu}%</th><th className="tnum">{mbText(g.rssMb)}</th><th /></tr>,
              ...g.rows.map((p) => (
                <tr key={p.pid}>
                  <td className="tnum">{p.pid}</td><td className="diag-cmd"><span className="truncate" style={{ display: 'block' }} title={p.command}>{p.command}</span></td><td className="tnum">{p.cpu}%</td><td className="tnum">{mbText(p.rssMb)}</td>
                  <td>{p.side === 'server' && p.category !== 'server' && (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => void signal(p.pid, 'SIGINT', p.command)}>{t('Interrupt')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => void signal(p.pid, 'SIGKILL', p.command)}>{t('Kill')}</Button>
                    </>
                  )}</td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
      )}
    </Sec>
  )
}

/** The one timeline: CPU, memory and disk of everything Tabs runs. */
export function Timeline({ res }: { res: Reading }) {
  const { d, win, setWin } = res
  return (
      <Sec title={t('Timeline')} setting="diagnostics.timeline">
        <SettingRow label={t('Window')}><Select label={t('Timeline window')} value={win} options={WINDOWS} onChange={setWin} /></SettingRow>
        {d && (
          <>
            <p className="hint">{t('CPU of everything Tabs runs')}</p>
            <Spark values={d.history.map((h) => h.total.cpu)} label={t('CPU percent')} />
            <p className="hint">{t('Memory of everything Tabs runs')}</p>
            <Spark values={d.history.map((h) => h.total.rssMb)} label={t('Memory in megabytes')} />
            <p className="hint">{t('Disk reads and writes of the server and agents')}</p>
            <Spark values={d.history.filter((h) => h.io).map((h) => h.io!.read + h.io!.write)} label={t('Disk I/O per second')} />
          </>
        )}
      </Sec>
  )
}

/** Dev mode, under More: the footprint of Tabs on this computer (server and agents, desktop app, monitor), host state and file I/O per operation. */
export function ResourceMonitor({ res }: { res: Reading }) {
  const { d, sig, err, load, recheck, clear } = res
  const r = d?.latest
  const row = (label: string, f: { procs: number; cpu: number; rssMb: number } | undefined, extra?: string) => (
    <tr><td>{label}</td><td className="tnum">{f ? f.procs : '–'}</td><td className="tnum">{f ? `${f.cpu}%` : '–'}</td><td className="tnum">{f ? mbText(f.rssMb) : '–'}</td><td className="tnum">{extra ?? ''}</td></tr>
  )
  const io = r?.io
  return (
    <>
      <Sec title={t('Resource monitor')} setting="diagnostics.resources" actions={<><Button size="sm" onClick={load}>{t('Refresh')}</Button><Button size="sm" onClick={recheck}>{t('Retry monitor')}</Button></>}>
        <ErrorBanner error={err} onRetry={load} onDismiss={clear} />
        {d && !d.health.ok && <p className="hint">{tn(d.health.failures, 'The monitor could not read the process list{v0}. It has failed {n} time in a row. Retry monitor tries again now.', 'The monitor could not read the process list{v0}. It has failed {n} times in a row. Retry monitor tries again now.', { v0: d.health.lastError ? `: ${d.health.lastError}` : '' })}</p>}
        {d && d.health.ok && d.health.lastOkAt && <p className="hint">{t('Collection is healthy. Last reading {v0}.', { v0: clock(d.health.lastOkAt, { hour: 'numeric', minute: '2-digit', second: '2-digit' }) })}</p>}
        {r && (
          <table className="diag-table" aria-label={t('Footprint of Tabs on this computer')}>
            <thead><tr><th>{t('Part')}</th><th>{t('Processes')}</th><th>{t('CPU')}</th><th>{t('Memory')}</th><th>{t('Disk I/O')}</th></tr></thead>
            <tbody>
              {row('Server and agents', r.serverAgents, io ? `${rateText(io.read, io.unit)} read, ${rateText(io.write, io.unit)} write` : 'Measuring…')}
              {row('Desktop app', r.desktop.procs ? r.desktop : undefined, r.desktop.procs ? undefined : 'Server runs on its own')}
              <tr><td>{t('Monitor')}</td><td className="tnum">–</td><td className="tnum">{r.monitor.cpu}%</td><td className="tnum">–</td><td className="tnum">{t('{ms} ms a reading', { ms: r.monitor.ms })}</td></tr>
              {row('Total', r.total)}
            </tbody>
          </table>
        )}
        {d && !r && <p className="hint">{t('No reading yet.')}</p>}
        {io?.unit === 'ops' && <p className="hint">{t('This system does not report bytes per process, so disk I/O counts the server\'s own block operations.')}</p>}
      </Sec>
      <Sec title={t('Host state')} setting="diagnostics.host">
        {d && (
          <>
            <SettingRow label={t('Memory free')}><span className="tnum">{d.host.memFreePct}%</span></SettingRow>
            <SettingRow label={t('CPU load')} desc={`One-minute load average on ${d.host.cores} cores.`}><span className="tnum">{d.host.load1}</span></SettingRow>
          </>
        )}
        {sig ? (
          <>
            <SettingRow label={t('Power source')}><span>{sig.onBattery ? t('Battery') : t('Plugged in')}</span></SettingRow>
            {sig.lowPower !== undefined && <SettingRow label={t('Low Power Mode')}><span>{sig.lowPower ? t('On') : t('Off')}</span></SettingRow>}
            <SettingRow label={t('Activity')}><span>{IDLE[sig.idle]}</span></SettingRow>
            <SettingRow label={t('Thermal state')}><span>{THERMAL[sig.thermal]}</span></SettingRow>
            <SettingRow label={t('CPU speed limit')} desc={t('The limit the system announced; nothing is shown until it announces one.')}><span className="tnum">{sig.speedLimit !== undefined ? `${sig.speedLimit}%` : t('None reported')}</span></SettingRow>
          </>
        ) : <p className="hint">{t('Power source, thermal state and activity come from the desktop app.')}</p>}
      </Sec>
      <Sec title={t('File I/O by operation')} setting="diagnostics.operations">
        {d && !d.operations.length && <p className="hint">{t('Nothing has been written since the server started.')}</p>}
        {d && d.operations.length > 0 && (
          <table className="diag-table" aria-label={t('Logical file I/O per operation since the server started')}>
            <thead><tr><th>{t('Operation')}</th><th>{t('Calls')}</th><th>{t('Read')}</th><th>{t('Written')}</th></tr></thead>
            <tbody>{d.operations.map((o) => <tr key={o.op}><td>{o.op}</td><td className="tnum">{o.calls}</td><td className="tnum">{bytesText(o.readBytes)}</td><td className="tnum">{bytesText(o.writeBytes)}</td></tr>)}</tbody>
          </table>
        )}
      </Sec>
    </>
  )
}
