import type { BindStatus, SetupBoxStatus, TailscaleStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { Banner, Spinner, Button } from '../ui'
import { rowDot, runtimeRow, type RowT } from './setupChecklistLib'
import { phoneReach } from '../plugins/devices/devices'
import { useViewActive } from './KeepAlive'
import { t } from '../../../shared/i18n'

/** Plain status rows for Bot computers: runtime, box image, phone access. One button per row; never a command to copy. */
export function SetupChecklist({ compact, setting }: { compact?: boolean; setting?: string }) {
  const { navigate } = useApp()
  const [s, setS] = useState<SetupBoxStatus | null>(null)
  const [ts, setTs] = useState<TailscaleStatus | null>(null)
  const [bind, setBind] = useState<BindStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [tsErr, setTsErr] = useState(false)
  const polled = useRef(false) // only a failed poll's own error is cleared by the next good poll
  const load = useCallback(() => { api.boxSetup().then((v) => { setS(v); if (polled.current) setErr(null); polled.current = false }).catch((e) => { polled.current = true; setErr(errText(e)) }) }, [])
  const busy = !!s && (s.starting || s.image.state === 'building')
  const viewActive = useViewActive()
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(load, busy ? 1500 : 6000); return () => clearInterval(t) }, [load, busy, viewActive])
  const loadTs = useCallback(() => { setTsErr(false); void api.bind().then(setBind).catch(() => {}); window.desktop.tailscaleStatus?.().then(setTs).catch(() => setTsErr(true)) }, [])
  useEffect(loadTs, [loadTs])
  if (!s) return err ? <Banner kind="error" onRetry={load} onDismiss={() => setErr(null)}>{err}</Banner> : null

  const act = (a: 'start' | 'install' | 'image') => () => api.boxSetup(a).then(setS)
  const { r: rt, act: rtAct } = runtimeRow(s)
  const img = s.image
  const ready = rt.ok
  const off = s.enabled === false // Bot computers are off by default: one gray row, no runtime or image nagging
  const rows: RowT[] = off ? [{ title: t('Bot computers'), line: 'Off. Turn on Bot computers for a Bot to give it one.', ok: false }] : [
    { ...rt, ...(rtAct ? { action: { label: rtAct === 'start' ? 'Start' : s.install.label, run: act(rtAct) } } : {}) },
    img.state === 'building'
      ? { title: t('Bot computer setup'), line: 'Building… this takes a few minutes the first time', ok: false, busy: true, lines: img.lines, ...(img.step && img.steps ? { progress: { step: img.step, steps: img.steps } } : {}) }
      : img.state === 'ready' ? { title: t('Bot computer setup'), line: 'Ready', ok: true, action: { label: t('Rebuild'), run: act('image') } }
      : img.state === 'error' ? { title: t('Bot computer setup'), line: errText(img.error ?? 'The build failed'), ok: false, bad: true, lines: img.lines, action: ready ? { label: t('Try again'), run: act('image') } : undefined }
      : { title: t('Bot computer setup'), line: ready ? 'Not set up yet' : 'Waiting for the step above', ok: false, action: ready ? { label: t('Build'), run: act('image') } : undefined },
  ]
  if (!compact) {
    // Pairing lives in one place, Settings > Serving; this row only reports it and links there.
    const go = { label: t('Set up'), run: async () => navigate('settings:backends') }
    rows.push(!ts ? (tsErr ? { title: t('Phone access'), line: "Couldn't check", ok: false, bad: true, action: { label: t('Retry'), run: async () => loadTs() } } : { title: t('Phone access'), line: 'Checking…', ok: false, busy: true })
      : phoneReach(ts, bind, '') ? { title: t('Phone access'), line: 'On', ok: true }
      : !ts.installed ? { title: t('Phone access'), line: 'Tailscale is not installed', ok: false, action: go }
      : { title: t('Phone access'), line: ts.connected ? 'Off' : 'Tailscale is not connected', ok: false, action: go })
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
          <span className="hint">{r.busy && <Spinner label={t('Working')} />} {r.line}</span>
        </div>
        {r.action && <Button disabled={working || r.busy} loading={working} onClick={() => void go()} size="sm">{r.action.label}</Button>}
      </div>
      {r.progress && <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={r.progress.steps} aria-valuenow={r.progress.step}><div className="progress-bar" style={{ '--p': r.progress.step / r.progress.steps } as CSSProperties} /></div>}
      {r.lines && r.lines.length > 0 && (
        <details open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
          <summary className="hint">{t('Details')}</summary>
          <pre className="mono hint" style={{ maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{r.lines.join('\n')}</pre>
        </details>
      )}
    </div>
  )
}
