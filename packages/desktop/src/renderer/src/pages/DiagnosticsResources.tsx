import { useCallback, useEffect, useState } from 'react'
import type { HostSignals } from '@boathouse/protocol'
import { api } from '../api'
import { notifyError } from '../context'
import { Button, Select } from '../ui'
import { useViewActive } from '../components/KeepAlive'
import { bytesText, groupByCategory, mbText, rateText, type Resources } from '../lib/resources'
import { SettingRow } from './settingRow'
import { ErrorBanner, Sec } from './common'

const WINDOWS = [{ value: String(5 * 60_000), label: 'Last 5 minutes' }, { value: String(15 * 60_000), label: 'Last 15 minutes' }, { value: String(60 * 60_000), label: 'Last hour' }]

/** A line over `values`, scaled to its own max. */
export function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <p className="hint">Collecting samples (one every 30 seconds)…</p>
  const max = Math.max(...values, 1)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 200},${38 - (v / max) * 36}`).join(' ')
  return <svg role="img" aria-label={`${label}, highest ${Math.round(max)}`} viewBox="0 0 200 40" width="200" height="40" preserveAspectRatio="none"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>
}

const THERMAL: Record<HostSignals['thermal'], string> = { unknown: 'Not reported', nominal: 'Normal', fair: 'Fair', serious: 'Serious (throttling)', critical: 'Critical (throttling hard)' }
const IDLE: Record<HostSignals['idle'], string> = { active: 'In use', idle: 'Idle', locked: 'Locked', unknown: 'Not reported' }

/** Dev mode, Diagnostics: the footprint of Tabs on this computer, split into the server and its agents, the desktop app and the monitor; host state; a timeline; a live process tree by category; and file I/O per operation. */
export function ResourceMonitor() {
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
  const retry = () => { api.healthResourcesRetry().then(load).catch(notifyError) }

  const r = d?.latest
  const row = (label: string, f: { procs: number; cpu: number; rssMb: number } | undefined, extra?: string) => (
    <tr><td>{label}</td><td className="tnum">{f ? f.procs : '–'}</td><td className="tnum">{f ? `${f.cpu}%` : '–'}</td><td className="tnum">{f ? mbText(f.rssMb) : '–'}</td><td className="tnum">{extra ?? ''}</td></tr>
  )
  const groups = r ? groupByCategory(r.tree) : []
  const io = r?.io
  return (
    <>
      <Sec title="Resource monitor" setting="diagnostics.resources" actions={<><Button size="sm" onClick={load}>Refresh</Button><Button size="sm" onClick={retry}>Retry monitor</Button></>}>
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        {d && !d.health.ok && <p className="hint">The monitor could not read the process list{d.health.lastError ? `: ${d.health.lastError}` : ''}. It has failed {d.health.failures} time{d.health.failures === 1 ? '' : 's'} in a row. Retry monitor tries again now.</p>}
        {d && d.health.ok && d.health.lastOkAt && <p className="hint">Collection is healthy. Last reading {new Date(d.health.lastOkAt).toLocaleTimeString()}.</p>}
        {r && (
          <table className="diag-table" aria-label="Footprint of Tabs on this computer">
            <thead><tr><th>Part</th><th>Processes</th><th>CPU</th><th>Memory</th><th>Disk I/O</th></tr></thead>
            <tbody>
              {row('Server and agents', r.serverAgents, io ? `${rateText(io.read, io.unit)} read, ${rateText(io.write, io.unit)} write` : 'Measuring…')}
              {row('Desktop app', r.desktop.procs ? r.desktop : undefined, r.desktop.procs ? undefined : 'Server runs on its own')}
              <tr><td>Monitor</td><td className="tnum">–</td><td className="tnum">{r.monitor.cpu}%</td><td className="tnum">–</td><td className="tnum">{r.monitor.ms} ms a reading</td></tr>
              {row('Total', r.total)}
            </tbody>
          </table>
        )}
        {d && !r && <p className="hint">No reading yet.</p>}
        {io?.unit === 'ops' && <p className="hint">This system does not report bytes per process, so disk I/O counts the server's own block operations.</p>}
      </Sec>
      <Sec title="Host state" setting="diagnostics.host">
        {d && (
          <>
            <SettingRow label="Memory free"><span className="tnum">{d.host.memFreePct}%</span></SettingRow>
            <SettingRow label="CPU load" desc={`One-minute load average on ${d.host.cores} cores.`}><span className="tnum">{d.host.load1}</span></SettingRow>
          </>
        )}
        {sig ? (
          <>
            <SettingRow label="Power source"><span>{sig.onBattery ? 'Battery' : 'Plugged in'}</span></SettingRow>
            {sig.lowPower !== undefined && <SettingRow label="Low Power Mode"><span>{sig.lowPower ? 'On' : 'Off'}</span></SettingRow>}
            <SettingRow label="Activity"><span>{IDLE[sig.idle]}</span></SettingRow>
            <SettingRow label="Thermal state"><span>{THERMAL[sig.thermal]}</span></SettingRow>
            <SettingRow label="CPU speed limit" desc="The limit the system announced; nothing is shown until it announces one."><span className="tnum">{sig.speedLimit !== undefined ? `${sig.speedLimit}%` : 'None reported'}</span></SettingRow>
          </>
        ) : <p className="hint">Power source, thermal state and activity come from the desktop app.</p>}
      </Sec>
      <Sec title="Timeline" setting="diagnostics.timeline">
        <SettingRow label="Window"><Select label="Timeline window" value={win} options={WINDOWS} onChange={setWin} /></SettingRow>
        {d && (
          <>
            <p className="hint">CPU of everything Tabs runs</p>
            <Spark values={d.history.map((h) => h.total.cpu)} label="CPU percent" />
            <p className="hint">Memory of everything Tabs runs</p>
            <Spark values={d.history.map((h) => h.total.rssMb)} label="Memory in megabytes" />
            <p className="hint">Disk reads and writes of the server and agents</p>
            <Spark values={d.history.filter((h) => h.io).map((h) => h.io!.read + h.io!.write)} label="Disk I/O per second" />
          </>
        )}
      </Sec>
      <Sec title="Process tree" setting="diagnostics.tree">
        {d && !groups.length && <p className="hint">No processes read yet.</p>}
        {groups.length > 0 && (
          <table className="diag-table" aria-label="Processes by category">
            <thead><tr><th>PID</th><th>Command</th><th>CPU</th><th>Memory</th></tr></thead>
            <tbody>
              {groups.map((g) => [
                <tr key={g.category}><th colSpan={2} scope="colgroup">{d!.labels[g.category]} ({g.rows.length})</th><th className="tnum">{g.cpu}%</th><th className="tnum">{mbText(g.rssMb)}</th></tr>,
                ...g.rows.map((p) => (
                  <tr key={p.pid}><td className="tnum">{p.pid}</td><td><span className="truncate" style={{ display: 'block', maxWidth: 360 }} title={p.command}>{p.command}</span></td><td className="tnum">{p.cpu}%</td><td className="tnum">{mbText(p.rssMb)}</td></tr>
                )),
              ])}
            </tbody>
          </table>
        )}
      </Sec>
      <Sec title="File I/O by operation" setting="diagnostics.operations">
        {d && !d.operations.length && <p className="hint">Nothing has been written since the server started.</p>}
        {d && d.operations.length > 0 && (
          <table className="diag-table" aria-label="Logical file I/O per operation since the server started">
            <thead><tr><th>Operation</th><th>Calls</th><th>Read</th><th>Written</th></tr></thead>
            <tbody>{d.operations.map((o) => <tr key={o.op}><td>{o.op}</td><td className="tnum">{o.calls}</td><td className="tnum">{bytesText(o.readBytes)}</td><td className="tnum">{bytesText(o.writeBytes)}</td></tr>)}</tbody>
          </table>
        )}
      </Sec>
    </>
  )
}
