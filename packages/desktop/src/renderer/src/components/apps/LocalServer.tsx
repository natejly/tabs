import { useEffect, useState } from 'react'
import { api, errText, type McpStdioInfo } from '../../api'
import { ErrorBanner } from '../../pages/common'
import { Button } from '../../ui'
import { useViewActive } from '../KeepAlive'

const STATE: Record<McpStdioInfo['status']['state'], string> = { running: 'Running', stopped: 'Stopped', starting: 'Starting', backoff: 'Restarting', idle: 'Not started (starts when a Bot uses it)' }

/** A local command server: what runs, where, its status, the log and Restart. */
export function LocalServer({ id, info: first, onChanged }: { id: string; info: McpStdioInfo; onChanged(): void }) {
  const [info, setInfo] = useState(first)
  const refresh = () => api.mcpServer(id).then((r) => r.stdio && setInfo(r.stdio)).catch(() => {})
  useEffect(() => { setInfo(first) }, [first])
  const viewActive = useViewActive()
  useEffect(() => { if (!viewActive) return; const t = setInterval(() => void refresh(), 3000); return () => clearInterval(t) }, [id, viewActive]) // eslint-disable-line react-hooks/exhaustive-deps
  const [log, setLog] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const st = info.status
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await fn() } catch (e) { setErr(e) } finally { setBusy(false) } }
  return (
    <div className="card stack" aria-label="Local command">
      <div className="row gap">
        <span className={`badge ${st.state === 'running' ? 'ok' : st.state === 'stopped' ? 'bad' : ''}`} role="status">{STATE[st.state]}</span>
        {info.sandboxed ? <span className="badge">Sandboxed</span> : <span className="badge warn" title="This program runs on your Mac with your user's access">Not sandboxed</span>}
      </div>
      {st.state === 'stopped' && <p className="hint">Stopped after repeated crashes{st.reason ? `: ${st.reason}` : ''}.</p>}
      {st.tail && <pre className="mono pre-wrap hint" aria-label="Last output">{st.tail}</pre>}
      <span className="mono pre-wrap">{info.commandLine}</span>
      {info.folders.length > 0 && <div className="stack">{info.folders.map((f) => <span key={f.path} className="hint"><span className="mono">{f.path}</span> ({f.write ? 'read and write' : 'read only'})</span>)}</div>}
      {info.envNames.length > 0 && <span className="hint">Variables: {info.envNames.join(', ')} (values are hidden)</span>}
      <div className="row gap">
        <Button type="button" disabled={busy} onClick={() => void act(async () => { await api.mcpRestart(id); await refresh(); onChanged() })} size="sm">Restart</Button>
        <Button type="button" disabled={busy} onClick={() => void act(async () => setLog(log === null ? (await api.mcpLog(id)).log || '(empty)' : null))} size="sm">{log === null ? 'View log' : 'Hide log'}</Button>
      </div>
      {log !== null && <pre className="mono pre-wrap" aria-label="Log">{log}</pre>}
      <ErrorBanner error={err ? errText(err) : null} onDismiss={() => setErr(null)} />
    </div>
  )
}
