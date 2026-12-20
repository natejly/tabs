import { useEffect, useState } from 'react'
import { api, errText, type McpStdioInfo } from '../../api'
import { ErrorBanner } from '../../pages/common'
import { Button } from '../../ui'
import { useViewActive } from '../KeepAlive'
import { t } from '../../../../shared/i18n'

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
    <div className="card stack" aria-label={t('Local command')}>
      <div className="row gap">
        <span className={`badge ${st.state === 'running' ? 'ok' : st.state === 'stopped' ? 'bad' : ''}`} role="status">{STATE[st.state]}</span>
        {info.sandboxed ? <span className="badge">{t('Sandboxed')}</span> : <span className="badge warn" title={t('This program runs on your Mac with your user\'s access')}>{t('Not sandboxed')}</span>}
      </div>
      {st.state === 'stopped' && <p className="hint">{t('Stopped after repeated crashes{v0}.', { v0: st.reason ? `: ${st.reason}` : '' })}</p>}
      {st.tail && <pre className="mono pre-wrap hint" aria-label={t('Last output')}>{st.tail}</pre>}
      <span className="mono pre-wrap">{info.commandLine}</span>
      {info.folders.length > 0 && <div className="stack">{info.folders.map((f) => <span key={f.path} className="hint"><span className="mono">{f.path}</span> ({f.write ? t('read and write') : t('read only')})</span>)}</div>}
      {info.envNames.length > 0 && <span className="hint">{t('Variables: {v0} (values are hidden)', { v0: info.envNames.join(', ') })}</span>}
      <div className="row gap">
        <Button type="button" disabled={busy} onClick={() => void act(async () => { await api.mcpRestart(id); await refresh(); onChanged() })} size="sm">{t('Restart')}</Button>
        <Button type="button" disabled={busy} onClick={() => void act(async () => setLog(log === null ? (await api.mcpLog(id)).log || '(empty)' : null))} size="sm">{log === null ? t('View log') : t('Hide log')}</Button>
      </div>
      {log !== null && <pre className="mono pre-wrap" aria-label={t('Log')}>{log}</pre>}
      <ErrorBanner error={err ? errText(err) : null} onDismiss={() => setErr(null)} />
    </div>
  )
}
