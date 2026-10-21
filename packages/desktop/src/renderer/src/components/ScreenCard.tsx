import type { Agent, DisplayResponse } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText, getConnection } from '../api'
import { bearerProtocol, CONTROL_IDLE_MS, controlBar, displayWsUrl, INITIAL_CONTROL, retryDelay, screenView, stepControl, viewOnly, type Conn, type ControlEvent } from '../lib/screen'
import { ErrorBanner } from '../pages/common'
import { Skeleton } from '../ui'

type RfbT = InstanceType<(typeof import('@novnc/novnc/lib/rfb.js'))['default']>

/** The Bot's screen: live and view-only by default, with an explicit Take control / hand back. Remount (key) per Bot. */
export function ScreenCard({ agent }: { agent: Agent }) {
  const id = agent.id
  const [d, setD] = useState<DisplayResponse | null>(null)
  const [conn, setConn] = useState<Conn>('idle')
  const [ctl, setCtl] = useState(INITIAL_CONTROL)
  const [fit, setFit] = useState(true)
  const [pop, setPop] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const host = useRef<HTMLDivElement>(null)
  const rfb = useRef<RfbT | null>(null)
  const ctlRef = useRef(INITIAL_CONTROL)
  const attempt = useRef(0)
  const retryTimer = useRef<ReturnType<typeof setTimeout>>()
  const idleTimer = useRef<ReturnType<typeof setTimeout>>()
  const alive = useRef(true)

  const refresh = useCallback(() => api.display(id).then((r) => alive.current && setD(r)).catch((e) => alive.current && setErr(e)), [id])

  const apply = useCallback(async (e: ControlEvent): Promise<void> => {
    const r = stepControl(ctlRef.current, e)
    ctlRef.current = r.state
    setCtl(r.state)
    if (rfb.current) { rfb.current.viewOnly = viewOnly(r.state); rfb.current.focusOnClick = r.state.on }
    clearTimeout(idleTimer.current)
    if (r.state.on) idleTimer.current = setTimeout(() => void apply('idle'), CONTROL_IDLE_MS)
    if (r.effect === 'confirm-dialog') return apply(confirm("You'll control this Bot's screen. It will pause while you do.") ? 'confirm' : 'cancel')
    if (r.effect === 'post-on') await api.setDisplayControl(id, true).catch((x) => { setErr(x); void apply('off') })
    if (r.effect === 'post-off') await api.setDisplayControl(id, false).catch(() => { /* the server also hands back when the window closes */ })
  }, [id])

  const disconnect = useCallback(() => { clearTimeout(retryTimer.current); rfb.current?.disconnect(); rfb.current = null }, [])
  const connect = useCallback(async () => {
    if (!host.current || rfb.current) return
    setConn('connecting')
    try {
      const [{ default: RFB }, c] = await Promise.all([import('@novnc/novnc/lib/rfb.js'), getConnection()])
      if (!alive.current || !host.current) return
      const r = new RFB(host.current, displayWsUrl(c.url, id), { wsProtocols: [bearerProtocol(c.token)] })
      r.viewOnly = viewOnly(ctlRef.current)
      r.scaleViewport = true
      r.clipViewport = false
      r.showDotCursor = true
      r.focusOnClick = ctlRef.current.on
      r.qualityLevel = 6
      r.compressionLevel = 4
      r.addEventListener('connect', () => { attempt.current = 0; setConn('live') })
      r.addEventListener('disconnect', () => {
        if (rfb.current !== r) return
        rfb.current = null
        void apply('off')
        const wait = retryDelay(attempt.current++)
        if (wait === null || !alive.current) return setConn('failed')
        setConn('retrying')
        retryTimer.current = setTimeout(() => {
          // Look first: reconnecting to a box that was stopped would wake it.
          api.display(id).then((r) => { if (!alive.current) return; setD(r); if (r.display === 'ready') void connect(); else setConn('idle') }).catch(() => setConn('idle'))
        }, wait)
      })
      rfb.current = r
    } catch (e) { setErr(e); setConn('failed') }
  }, [id, apply, refresh])

  // Mount: look, never wake. Unmount (tab or Bot change): hand the screen back and close.
  useEffect(() => {
    alive.current = true
    void refresh()
    return () => { alive.current = false; void apply('unmount'); clearTimeout(idleTimer.current); disconnect() }
  }, [refresh, apply, disconnect])
  // Poll while there is nothing live to look at (the Bot may wake it).
  useEffect(() => {
    if (conn === 'live') return
    const t = setInterval(() => void refresh(), 5000)
    return () => clearInterval(t)
  }, [conn, refresh])
  // Ready and visible: connect. Hidden: disconnect.
  useEffect(() => {
    if (d?.display === 'ready' && conn === 'idle' && !document.hidden) void connect()
  }, [d?.display, conn, connect])
  useEffect(() => {
    const onVis = () => { if (document.hidden) { void apply('off'); disconnect(); setConn('idle') } else void refresh() }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [apply, disconnect, refresh])
  useEffect(() => { if (rfb.current) rfb.current.scaleViewport = fit }, [fit, conn])
  // Input while in control keeps the 10-minute idle timer fresh.
  useEffect(() => {
    const el = host.current
    const bump = () => { if (ctlRef.current.on) { clearTimeout(idleTimer.current); idleTimer.current = setTimeout(() => void apply('idle'), CONTROL_IDLE_MS) } }
    el?.addEventListener('pointerdown', bump); el?.addEventListener('keydown', bump)
    return () => { el?.removeEventListener('pointerdown', bump); el?.removeEventListener('keydown', bump) }
  }, [apply])

  const wake = async () => {
    setErr(null)
    attempt.current = 0
    try { setD(await api.wakeDisplay(id)); setConn('idle') } catch (e) { setErr(e) }
  }
  const v = screenView(d, conn)
  const working = v.live && !ctl.on && agent.status === 'working'
  const bar = controlBar(ctl, v.live, agent.name)
  const copy = (t: string) => void navigator.clipboard?.writeText(t)
  return (
    <section className={`pane-section screen-card${pop ? ' popped' : ''}`}>
      <ErrorBanner error={err} onRetry={() => { setErr(null); void refresh() }} onDismiss={() => setErr(null)} />
      <div className="row gap">
        <h3 className="pane-title grow">Screen</h3>
        <span className={`badge ${v.badge.tone}`}>{v.badge.text}</span>
      </div>
      <div className="row gap wrap">
        <button className={ctl.on ? 'btn sm' : 'btn sm primary'} disabled={!v.live} aria-pressed={ctl.on} title="Mouse and keyboard go to the Bot's screen. It pauses while you do." onClick={() => void apply(ctl.on ? 'off' : 'ask')}>{ctl.on ? 'Hand back' : 'Take control'}</button>
        <span className="grow" />
        <button className="btn sm ghost" aria-pressed={fit} onClick={() => setFit((x) => !x)}>{fit ? 'Fit' : '100%'}</button>
        <button className="btn sm ghost" aria-pressed={pop} onClick={() => setPop((x) => !x)}>{pop ? 'Close' : 'Pop out'}</button>
      </div>
      {bar.text && <div className={`screen-control-bar ${bar.tone}`} role="status">{bar.text}</div>}
      <div className={`screen-frame${ctl.on ? ' control' : ''}${v.live ? '' : ' idle'}`}>
        {!d && <Skeleton lines={2} />}
        <div ref={host} className="screen-host" aria-label="Bot's screen" />
        {!v.live && d && (
          <div className="screen-placeholder">
            {v.canWake ? <button className="btn" onClick={() => void (conn === 'failed' ? (attempt.current = 0, setConn('idle')) : wake())}>{v.placeholder}</button> : <span>{v.placeholder}</span>}
            {d.display === 'unavailable' && d.state !== 'unavailable' && <button className="btn sm" onClick={() => copy('pnpm box:build')}>Copy build command</button>}
          </div>
        )}
        {working && <span className="screen-chip working">Bot is working</span>}
      </div>
      {err != null && !!(err instanceof Error) && <span className="hint">{errText(err)}</span>}
    </section>
  )
}
