import type { SetupBoxStatus, TailscaleStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { Banner, Spinner } from '../ui'
import { rowDot, runtimeRow, type RowT } from './setupChecklistLib'

/** Plain status rows for Bot computers: runtime, box image, phone access. One button per row; never a command to copy. */
export function SetupChecklist({ compact, setting }: { compact?: boolean; setting?: string }) {
  const { navigate } = useApp()
  const [s, setS] = useState<SetupBoxStatus | null>(null)
  const [ts, setTs] = useState<TailscaleStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [tsErr, setTsErr] = useState(false)
  const polled = useRef(false) // only a failed poll's own error is cleared by the next good poll
  const load = useCallback(() => { api.boxSetup().then((v) => { setS(v); if (polled.current) setErr(null); polled.current = false }).catch((e) => { polled.current = true; setErr(errText(e)) }) }, [])
  const busy = !!s && (s.starting || s.image.state === 'building')
  useEffect(() => { load(); const t = setInterval(load, busy ? 1500 : 6000); return () => clearInterval(t) }, [load, busy])
  const loadTs = useCallback(() => { setTsErr(false); window.desktop.tailscaleStatus?.().then(setTs).catch(() => setTsErr(true)) }, [])
  useEffect(loadTs, [loadTs])
  if (!s) return err ? <Banner kind="error" onRetry={load} onDismiss={() => setErr(null)}>{err}</Banner> : null

  const act = (a: 'start' | 'install' | 'image') => () => api.boxSetup(a).then(setS)
  const { r: rt, act: rtAct } = runtimeRow(s)
  const img = s.image
  const ready = rt.ok
  const off = s.enabled === false // Bot computers are off by default: one gray row, no runtime or image nagging
  const rows: RowT[] = off ? [{ title: 'Bot computers (containers)', line: 'Off. Turn them on in Connections (Apps) to give a Bot its own Linux computer; the runtime and image are set up only then.', ok: false, action: { label: 'Open', run: async () => navigate('settings:connections') } }] : [
    { ...rt, ...(rtAct ? { action: { label: rtAct === 'start' ? 'Start' : s.install.label, run: act(rtAct) } } : {}) },
    img.state === 'building'
      ? { title: 'Bot computer image', line: 'Building… this takes a few minutes the first time', ok: false, busy: true, lines: img.lines, ...(img.step && img.steps ? { progress: { step: img.step, steps: img.steps } } : {}) }
      : img.state === 'ready' ? { title: 'Bot computer image', line: 'Ready', ok: true, action: { label: 'Rebuild', run: act('image') } }
      : img.state === 'error' ? { title: 'Bot computer image', line: errText(img.error ?? 'The build failed'), ok: false, bad: true, lines: img.lines, action: ready ? { label: 'Try again', run: act('image') } : undefined }
      : { title: 'Bot computer image', line: ready ? 'Not built yet' : 'Waiting for the container runtime', ok: false, action: ready ? { label: 'Build', run: act('image') } : undefined },
  ]
  if (!compact) {
    // Pairing lives in one place, Connections > Devices; this row only reports it and links there.
    const go = { label: 'Set up', run: async () => navigate('settings:connections') }
    rows.push(!ts ? (tsErr ? { title: 'Phone access', line: "Couldn't check", ok: false, bad: true, action: { label: 'Retry', run: async () => loadTs() } } : { title: 'Phone access', line: 'Checking…', ok: false, busy: true })
      : ts.serveUrl ? { title: 'Phone access', line: 'On', ok: true }
      : !ts.installed ? { title: 'Phone access', line: 'Tailscale is not installed', ok: false, action: go }
      : { title: 'Phone access', line: ts.connected ? 'Off' : 'Tailscale is not connected', ok: false, action: go })
  }
  return (
    <div className="stack gap" data-setting={setting}>
      {rows.map((r) => <Row key={r.title} r={r} onErr={setErr} open={open} setOpen={setOpen} />)}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
    </div>
  )
}

function Row({ r, onErr, open, setOpen }: { r: RowT; onErr: (e: string | null) => void; open: boolean; setOpen: (v: boolean) => void }) {
  const [working, setWorking] = useState(false)
  const go = async () => { setWorking(true); onErr(null); try { await r.action!.run() } catch (e) { onErr(errText(e)) } finally { setWorking(false) } }
  return (
    <div className="field">
      <div className="row gap-3">
        <span className={`dot ${rowDot(r)}`} aria-hidden="true" />
        <div className="grow stack">
          <span className="item-title">{r.title}</span>
          <span className="hint">{r.busy && <Spinner label="Working" />} {r.line}</span>
        </div>
        {r.action && <button className="btn sm" disabled={working || r.busy} aria-busy={working} onClick={() => void go()}>{r.action.label}</button>}
      </div>
      {r.progress && <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={r.progress.steps} aria-valuenow={r.progress.step}><div className="progress-bar" style={{ width: `${Math.round((100 * r.progress.step) / r.progress.steps)}%` }} /></div>}
      {r.lines && r.lines.length > 0 && (
        <details open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
          <summary className="hint">Details</summary>
          <pre className="mono hint" style={{ maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{r.lines.join('\n')}</pre>
        </details>
      )}
    </div>
  )
}
