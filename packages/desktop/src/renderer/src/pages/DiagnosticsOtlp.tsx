import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { Button } from '../ui'
import { useViewActive } from '../components/KeepAlive'
import { checkText, type OtlpInfo, type Signal } from '../lib/resources'
import { SettingRow } from './settingRow'
import { ErrorBanner, Sec, type Save } from './common'
import { t } from '../../../shared/i18n'

const ROWS: { signal: Signal; key: 'tracesUrl' | 'metricsUrl' | 'logsUrl'; setting: string; label: string; ph: string }[] = [
  { signal: 'traces', key: 'tracesUrl', setting: 'diagnostics.otlp-traces', get label() { return t('Traces endpoint') }, ph: 'http://localhost:4318/v1/traces' },
  { signal: 'metrics', key: 'metricsUrl', setting: 'diagnostics.otlp-metrics', get label() { return t('Metrics endpoint') }, ph: 'http://localhost:4318/v1/metrics' },
  { signal: 'logs', key: 'logsUrl', setting: 'diagnostics.otlp-logs', get label() { return t('Logs endpoint') }, ph: 'http://localhost:4318/v1/logs' },
]

function Endpoint({ row, info, save }: { row: (typeof ROWS)[number]; info: OtlpInfo | null; save: Save }) {
  const { settings } = useApp()
  const saved = settings?.telemetry?.[row.key] ?? ''
  const [text, setText] = useState(saved)
  const [result, setResult] = useState('')
  useEffect(() => setText(saved), [saved])
  const run = info?.running[row.signal]
  const sent = info?.status[row.signal]
  const commit = () => { if (text.trim() !== saved) void save({ telemetry: { ...settings!.telemetry, [row.key]: text.trim() } }).catch(() => setText(saved)) }
  const test = async () => { setResult('Testing…'); try { setResult(checkText(await api.healthOtlpCheck(row.signal, text.trim()))) } catch (e) { setResult(e instanceof Error ? e.message : 'Could not test') } }
  return (
    <>
    <SettingRow setting={row.setting} label={row.label} desc={t('Leave it empty to keep this signal off.')} block>
      {(id) => (
        <span className="row" style={{ gap: 8 }}>
          <input id={id} className="grow" type="url" placeholder={row.ph} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
          <Button size="sm" disabled={!text.trim()} onClick={() => void test()}>{t('Test')}</Button>
          <span className="hint" role="status">{result}</span>
        </span>
      )}
    </SettingRow>
    {run && <p className="hint">{t('Sending to {url}{v1}. {v2}', { url: run.url, v1: run.source === 'env' ? ' (set by an environment variable)' : '', v2: sent ? (sent.ok ? `Last send worked (${sent.sent} item${sent.sent === 1 ? '' : 's'}).` : `Last send failed${sent.error ? `: ${sent.error}` : sent.status ? ` (${sent.status})` : ''}.`) : 'Nothing sent yet.' })}</p>}
    </>
  )
}

/** Dev mode, Diagnostics: where traces, metrics and logs go, as OTLP over HTTP. Saved endpoints apply when the server restarts; environment variables win and may carry headers. */
export function OtlpExport({ save }: { save: Save }) {
  const [info, setInfo] = useState<OtlpInfo | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const active = useViewActive()
  const load = useCallback(() => { api.healthOtlp().then((x) => { setInfo(x); setErr(null) }).catch(setErr) }, [])
  useEffect(() => {
    if (!active) return
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 10_000)
    return () => clearInterval(t)
  }, [active, load])
  const pending = info && ROWS.some((r) => info.running[r.signal]?.source !== 'env' && (info.running[r.signal]?.url ?? '') !== info.saved[r.key])
  return (
    <Sec title={t('OpenTelemetry export')} setting="diagnostics.otlp">
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <p className="hint">{t('Sends to your own collector over OTLP/HTTP with JSON bodies. The OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_EXPORTER_OTLP_HEADERS and OTEL_EXPORTER_OTLP_PROTOCOL environment variables override these addresses and add headers or protobuf encoding. Changes apply after the server restarts.')}</p>
      {pending && <p className="hint">{t('Saved addresses differ from what the server is using. Restart the server to apply them.')}</p>}
      {ROWS.map((r) => <Endpoint key={r.signal} row={r} info={info} save={save} />)}
    </Sec>
  )
}
