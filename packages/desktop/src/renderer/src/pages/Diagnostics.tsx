import '../components/hostpressure.css'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { notifyError } from '../context'
import { Button, Select, askConfirm } from '../ui'
import { useViewActive } from '../components/KeepAlive'
import type { Diagnostics } from '../lib/hostPressure'
import { SettingRow } from './settingRow'
import { ErrorBanner, Sec } from './common'

const WINDOWS = [{ value: String(5 * 60_000), label: 'Last 5 minutes' }, { value: String(15 * 60_000), label: 'Last 15 minutes' }, { value: String(60 * 60_000), label: 'Last hour' }]
const mb = (n: number): string => (n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n} MB`)

/** A line over `values`, scaled to its own max. */
function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <p className="hint">Collecting samples (one every 30 seconds)…</p>
  const max = Math.max(...values, 1)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 200},${38 - (v / max) * 36}`).join(' ')
  return <svg role="img" aria-label={`${label}, highest ${Math.round(max)}`} viewBox="0 0 200 40" width="200" height="40" preserveAspectRatio="none"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>
}

const copy = (text: string) => { void navigator.clipboard?.writeText(text).catch(() => {}) }

/** Dev mode, Diagnostics: the server's live child processes (stop one), their CPU and memory over time, the latest and most common failures, and the logs folder. */
export function DiagnosticsPage() {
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
      <Sec title="Child processes" setting="diagnostics.processes" actions={<Button size="sm" onClick={load}>Refresh</Button>}>
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        {d && !d.processes.length && <p className="hint">The server has no child processes right now.</p>}
        {d && d.processes.length > 0 && (
          <table className="diag-table" aria-label="Child processes of the server">
            <thead><tr><th>PID</th><th>Command</th><th>CPU</th><th>Memory</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {d.processes.map((p) => (
                <tr key={p.pid}>
                  <td className="tnum">{p.pid}</td>
                  <td><span className="truncate" style={{ paddingLeft: p.depth * 14, display: 'block', maxWidth: 360 }} title={p.command}>{p.command}</span></td>
                  <td className="tnum">{p.cpu}%</td>
                  <td className="tnum">{mb(p.rssMb)}</td>
                  <td>
                    <Button size="sm" variant="ghost" onClick={() => void signal(p.pid, 'SIGINT', p.command)}>Interrupt</Button>
                    <Button size="sm" variant="ghost" onClick={() => void signal(p.pid, 'SIGKILL', p.command)}>Kill</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Sec>
      <Sec title="Process history" setting="diagnostics.history">
        <SettingRow label="Window">
          <Select label="History window" value={win} options={WINDOWS} onChange={setWin} />
        </SettingRow>
        {d && (
          <>
            <p className="hint">CPU of the server and its children</p>
            <Spark values={d.history.map((h) => h.cpu)} label="CPU percent" />
            <p className="hint">Memory of the server and its children</p>
            <Spark values={d.history.map((h) => h.rssMb)} label="Memory in megabytes" />
          </>
        )}
      </Sec>
      <Sec title="Failure summary" setting="diagnostics.failures">
        {d && !d.failures.latest.length && <p className="hint">No recent failures.</p>}
        {d && d.failures.common.length > 0 && (
          <>
            <p className="hint">Most common</p>
            <ul className="list">{d.failures.common.map((f) => <li key={f.msg} className="list-item"><span className="badge">{f.n}×</span> {f.msg} <Button size="sm" variant="ghost" onClick={() => copy(f.msg)}>Copy</Button></li>)}</ul>
          </>
        )}
        {d && d.failures.latest.length > 0 && (
          <>
            <p className="hint">Latest</p>
            <ul className="list">{d.failures.latest.map((f) => <li key={f.ts + f.msg} className="list-item"><span className="hint">{new Date(f.ts).toLocaleTimeString()} {f.surface}</span> {f.msg} <Button size="sm" variant="ghost" onClick={() => copy(`${f.ts} ${f.surface} ${f.msg}`)}>Copy</Button></li>)}</ul>
          </>
        )}
      </Sec>
      <Sec title="Logs" setting="diagnostics.logs">
        <SettingRow label="Open logs folder" desc={d?.logsDir ?? 'The folder the server writes server.log to.'}>
          <Button disabled={!d || typeof window.desktop?.revealPath !== 'function'} onClick={reveal}>Open logs folder</Button>
        </SettingRow>
      </Sec>
    </>
  )
}
