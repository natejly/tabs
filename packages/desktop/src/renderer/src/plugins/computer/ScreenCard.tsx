import type { Agent, DisplayResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { on, requestPane } from '../../lib/bus'
import { consumeTakeover, CONTROL_IDLE_MS, controlBar, escapeTarget, INITIAL_CONTROL, screenView, stepControl, viewOnly, type Conn, type ControlEvent } from './screen'
import { attachScreen, refreshScreen, retryScreen, type ScreenClaim } from '../../lib/screenLink'
import { ErrorBanner } from '../../pages/common'
import { askConfirm, Skeleton, Button, Tip } from '../../ui'
import { useViewActive } from '../../components/KeepAlive'
import { t } from '../../../../shared/i18n'

/** The Bot's screen: live and view-only by default, with an explicit Take control / hand back. Remount (key) per Bot. */
export function ScreenCard({ agent, tab }: { agent: Agent; /** In its own tab: the tab says what it is, and the button says Take over. */ tab?: boolean }) {
  const id = agent.id
  const [d, setD] = useState<DisplayResponse | null>(null)
  const [conn, setConn] = useState<Conn>('idle')
  const [ctl, setCtl] = useState(INITIAL_CONTROL)
  const [fit, setFit] = useState(true)
  const [pop, setPop] = useState(false)
  const [full, setFull] = useState(false)
  const [note, setNote] = useState('')
  const [snap, setSnap] = useState<string | null>(null)
  const [err, setErr] = useState<unknown>(null)
  /** Seconds since Wake was clicked; null when not waking. A cold Apple container takes ~30 s. */
  const [waking, setWaking] = useState<number | null>(null)
  const slot = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const claim = useRef<ScreenClaim | null>(null)
  const ctlRef = useRef(INITIAL_CONTROL)
  const noteRef = useRef('')
  const idleTimer = useRef<ReturnType<typeof setTimeout>>()
  const alive = useRef(true)

  const refresh = useCallback(() => api.display(id).then((r) => alive.current && setD(r)).catch((e) => alive.current && setErr(e)), [id])

  const apply = useCallback(async (e: ControlEvent): Promise<void> => {
    const r = stepControl(ctlRef.current, e)
    ctlRef.current = r.state
    setCtl(r.state)
    if (claim.current) { claim.current.viewOnly = viewOnly(r.state); refreshScreen(id) }
    clearTimeout(idleTimer.current)
    if (r.state.on) idleTimer.current = setTimeout(() => void apply('idle'), CONTROL_IDLE_MS)
    if (r.effect === 'confirm-dialog') return apply(await askConfirm({ title: t('Take control?'), body: "You'll control this Bot's screen. It will pause while you do.", confirmLabel: t('Take control') }) ? 'confirm' : 'cancel')
    if (r.effect === 'post-on') await api.setDisplayControl(id, true).catch((x) => { setErr(x); void apply('off') })
    if (r.effect === 'post-off') {
      const n = noteRef.current.trim()
      noteRef.current = ''
      setNote('')
      await api.setDisplayControl(id, false, n || undefined).catch(() => { /* the server also hands back when the window closes */ })
    }
  }, [id])

  useEffect(() => {
    alive.current = true
    void refresh()
    if (consumeTakeover(id)) void apply('ask')
    const off = on('take-control', (who) => { if (who === id && consumeTakeover(id)) void apply('ask') })
    return () => { alive.current = false; void apply('unmount'); clearTimeout(idleTimer.current); off() }
  }, [refresh, apply, id])
  const viewActive = useViewActive()
  useEffect(() => {
    if (conn === 'live' || !viewActive) return
    const t = setInterval(() => void refresh(), 5000)
    return () => clearInterval(t)
  }, [conn, refresh, viewActive])
  useEffect(() => {
    const el = slot.current
    if (!el || d?.display !== 'ready') return
    const c: ScreenClaim = {
      el, size: 'panel', viewOnly: viewOnly(ctlRef.current), fit: true,
      onStatus: (s) => alive.current && setConn(s),
      onSnap: (url) => alive.current && setSnap(url),
      onControlLost: () => void apply('off'),
    }
    claim.current = c
    const detach = attachScreen(id, c)
    return () => { claim.current = null; detach() }
  }, [id, d?.display, apply])
  useEffect(() => {
    if (!claim.current) return
    claim.current.size = full ? 'full' : 'panel'
    claim.current.fit = fit
    refreshScreen(id)
  }, [full, fit, id])
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === frame.current)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  useEffect(() => {
    if (!full && !pop) return
    const onKey = (e: KeyboardEvent) => {
      const t = escapeTarget(e.key, full, pop)
      if (!t) return
      e.preventDefault(); e.stopPropagation()
      if (t === 'full') void document.exitFullscreen?.()
      else setPop(false)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [full, pop])
  useEffect(() => {
    const el = slot.current
    const bump = () => { if (ctlRef.current.on) { clearTimeout(idleTimer.current); idleTimer.current = setTimeout(() => void apply('idle'), CONTROL_IDLE_MS) } }
    el?.addEventListener('pointerdown', bump); el?.addEventListener('keydown', bump)
    return () => { el?.removeEventListener('pointerdown', bump); el?.removeEventListener('keydown', bump) }
  }, [apply, conn])

  const wake = async () => {
    if (waking !== null) return
    setErr(null); setWaking(0)
    const t0 = Date.now(), tick = setInterval(() => setWaking(Math.floor((Date.now() - t0) / 1000)), 1000)
    try { setD(await api.wakeDisplay(id)); setConn('idle') } catch (e) { setErr(e) } finally { clearInterval(tick); setWaking(null) }
  }
  const v = screenView(d, conn)
  const working = v.live && !ctl.on && agent.status === 'working'
  const bar = controlBar(ctl, v.live, agent.name)
  const copy = (t: string) => void navigator.clipboard?.writeText(t)
  const toggleFull = () => {
    const el = frame.current
    if (!el) return
    if (document.fullscreenElement === el) void document.exitFullscreen()
    else void el.requestFullscreen?.()
  }
  return (
    <section className={`pane-section screen-card${pop ? ' popped' : ''}`}>
      <ErrorBanner error={err} onRetry={() => { setErr(null); void refresh() }} onDismiss={() => setErr(null)} />
      <div className="row gap">
        <span className="grow" /> {/* the Computer pane's one heading ("Bot's computer") is above */}
        <span className={`badge ${v.badge.tone}`}>{v.badge.text}</span>
      </div>
      <div className="row gap wrap">
        <Tip label={t('Mouse and keyboard go to the Bot\'s screen. It will pause while you do.')}><button className={ctl.on ? 'btn sm' : 'btn sm primary'} disabled={!v.live} aria-pressed={ctl.on} onClick={() => void apply(ctl.on ? 'off' : 'ask')}>{ctl.on ? t('Hand back') : tab ? t('Take over') : t('Take control')}</button></Tip>
        {ctl.on && <input className="input grow" aria-label={t('Note for the Bot')} placeholder={t('Note for the Bot (optional)')} maxLength={500} value={note} onChange={(e) => { noteRef.current = e.target.value; setNote(e.target.value) }} />}
        {!ctl.on && <span className="grow" />}
        <Button aria-pressed={fit} onClick={() => setFit((x) => !x)} variant="ghost" size="sm">{fit ? t('Fit') : '100%'}</Button>
        <Button aria-pressed={pop} onClick={() => setPop((x) => !x)} variant="ghost" size="sm">{pop ? t('Close') : t('Pop out')}</Button>
        <Button aria-pressed={full} onClick={toggleFull} variant="ghost" size="sm">{full ? t('Exit full screen') : t('Full screen')}</Button>
      </div>
      {bar.text && <div className={`screen-control-bar ${bar.tone}`} role="status">{bar.text}</div>}
      <div ref={frame} className={`screen-frame${ctl.on ? ' control' : ''}${v.live ? '' : ' idle'}`}>
        {!d && <Skeleton lines={2} />}
        <div ref={slot} className="screen-slot" aria-label={t('Bot\'s screen')} />
        {snap && <img className="screen-snap" alt="" src={snap} />}
        {!v.live && d && (
          <div className="screen-placeholder">
            {waking !== null ? <span>{`Waking… ${waking}s`}</span> : v.canWake ? <Button onClick={() => void (conn === 'failed' ? retryScreen(id) : wake())}>{v.placeholder}</Button> : <span>{v.placeholder}</span>}
            {d.display === 'unavailable' && d.state !== 'unavailable' && <Button onClick={() => copy('pnpm box:build')} size="sm">{t('Copy build command')}</Button>}
          </div>
        )}
        {full && <Button type="button" aria-label={t('Exit full screen')} onClick={toggleFull} size="sm" className="screen-exit">{t('Exit full screen')}</Button>}
        {working && <span className="screen-chip working">{t('Bot is working')}</span>}
      </div>
      {err !== null && err !== undefined && <span className="hint">{errText(err)}</span>}
    </section>
  )
}

/** Small live view in the chat while the Bot is using the screen. Click opens the Computer tab. Shares the panel's VNC connection. */
export function ScreenThumb({ agentId }: { agentId: string }) {
  const slot = useRef<HTMLDivElement>(null)
  const [snap, setSnap] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const viewActive = useViewActive()
  useEffect(() => {
    let dead = false
    const look = () => api.display(agentId).then((r) => { if (!dead) setReady(r.display === 'ready') }).catch(() => {})
    void look()
    const t = viewActive ? setInterval(look, 5000) : undefined
    return () => { dead = true; clearInterval(t) }
  }, [agentId, viewActive])
  useEffect(() => {
    const el = slot.current
    if (!el || !ready) return
    return attachScreen(agentId, { el, size: 'thumb', viewOnly: true, fit: true, onStatus: () => {}, onSnap: setSnap, onControlLost: () => {} })
  }, [agentId, ready])
  return (
    <button type="button" className="screen-thumb" aria-label={t('Open the Bot\'s screen')} onClick={() => requestPane('Computer')}>
      <div ref={slot} className="screen-slot" />
      {snap && <img alt="" src={snap} />}
      {!ready && !snap && <span>{t('Screen')}</span>}
    </button>
  )
}
