import { containBox, keyMsg, pagePoint, type Agent, type EntryBody, type PendingApproval, type Presentation } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent } from 'react'
import { api, errText, req } from '../../api'
import { Icon } from '../../components/icons'
import { approvalErr } from '../../components/entries/ApprovalCardView'
import { ApprovalCard } from '../../components/entries/ApprovalCard'
import { useApp } from '../../context'
import { botStyleOf } from '../../lib/botColor'
import { emit } from '../../lib/bus'
import { addrParts, allowChip, typedUrl } from '../../lib/browserTab'
import { foldSteps } from '../../lib/browserTabs'
import { useBrowserFeed } from '../../lib/browserFeed'
import { botWebCtl, botWebSlot, setBotWebHeld, setBotWebHover, setBotWebSlot, useBotWeb } from '../../lib/botWeb'
import { LayerPortal } from '../../components/BotWebHost'
import { openAppNext } from '../../lib/tour'
import { useEvents } from '../../useEvents'
import { Avatar, Tip } from '../../ui'
import './browsertab.css'

type Approval = Extract<EntryBody, { kind: 'approval' }>

/** The pending always-asks card for this Bot's browser, plus the plain-words detail the transcript card carries (never invented here). */
function useBrowserApproval(agentId: string) {
  const [pend, setPend] = useState<PendingApproval | null>(null)
  const [pres, setPres] = useState<Record<string, Approval | undefined>>({})
  const load = useCallback(() => { api.pendingApprovals().then((l) => setPend(l.find((a) => a.agentId === agentId && a.toolName === 'boathouse_browser') ?? null)).catch(() => {}) }, [agentId])
  useEffect(() => { load(); const t = setInterval(load, 3000); return () => clearInterval(t) }, [load])
  useEvents({
    agentId,
    onMessage: (m) => {
      if (m.channel !== 'entry' || m.data.agentId !== agentId || m.data.body.kind !== 'approval') return
      const b = m.data.body
      setPres((p) => ({ ...p, [b.approvalId]: b }))
      load()
    },
  }, [agentId])
  const body = pend ? pres[pend.approvalId] : undefined
  return { pend, body, pres: body?.presentation, load }
}

function ApprovalPanel({ a, body, pres, bot, done, agentId }: { a: PendingApproval; body?: Approval; pres?: Presentation; bot: string; done(): void; agentId: string }) {
  // The same card the chat shows (Bot color, Esc/Enter, errors), when its transcript entry has arrived; the plain fallback only covers the moment before.
  if (body?.status === 'pending') return <div className="bt-chatcard"><ApprovalCard approval={body} agentId={agentId} /></div>
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = (r: 'allow-once' | 'deny') => { setBusy(true); setErr(null); api.resolveApproval(a.approvalId, r, a.actionHash).then(done).catch((e) => setErr(approvalErr(e))).finally(() => setBusy(false)) }
  const rows = pres?.fields?.length ? pres.fields : [{ label: 'Action', value: a.summary }]
  return (
    <div className="bt-approval" role="group" aria-label={`${bot} needs you`}>
      <div className="bt-kicker warn">NEEDS YOU</div>
      <div className="bt-approval-title">{pres?.title ?? a.title}</div>
      <div className="bt-rows">{rows.map((r) => <div key={r.label} className="bt-row"><span>{r.label}</span><span className="truncate" title={r.value}>{r.value}</span></div>)}</div>
      <div className="bt-note">{pres?.warning ?? 'Sends, payments and sign-ins always ask, even on Act on its own or on an allowed site.'}</div>
      {err && <div className="bt-err" role="alert">{err}</div>}
      <div className="bt-actions">
        <button type="button" className="bt-btn warn" disabled={busy} onClick={() => go('allow-once')}>Approve</button>
        <button type="button" className="bt-btn ghost" disabled={busy} onClick={() => go('deny')}>Not now</button>
      </div>
    </div>
  )
}

/** The popover behind ⓘ: what "Asks first" and "its own logins" meant as chips, in plain words. */
function AboutPop({ name, chip, onClose, anchor, desktop }: { name: string; chip: string | null; onClose(): void; anchor: HTMLElement | null; desktop: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: PointerEvent) => { const t = e.target as Element; if (!ref.current?.contains(t) && !t.closest?.('[aria-label="About this browser"]')) onClose() } // the ⓘ button itself toggles
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key, true); window.addEventListener('blur', onClose) // a click in the page moves focus to its webview
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', onClose) }
  }, [anchor, onClose])
  const body = (
    <div ref={ref} className="bt-pop" role="dialog" aria-label="About this browser">
      <div className="bt-pop-t">{name}&apos;s browser</div>
      <div className="bt-pop-r"><strong>Its own logins.</strong> {name} never sees the sites you are signed in to, unless you hand it a page.</div>
      <div className="bt-pop-r"><strong>Asks first.</strong> {name} checks with you before it buys, sends or signs in.</div>
      {chip === 'Allowed site' && <div className="bt-pop-r"><strong>Allowed site.</strong> You allowed this site, so {name} can work here without asking each time.</div>}
    </div>
  )
  return desktop ? <LayerPortal anchor={anchor}>{body}</LayerPortal> : body
}

/**
 * A Bot's page on the Stage: the live page fills the area under one toolbar. On the desktop the page is a real webview (BotWebHost) drawn over this page's stage;
 * elsewhere frames arrive over the plugin's socket and the owner's mouse and keys go back only while "Take over" is on (the Bot's tool calls are held by the same
 * switch). `pageKey`: a specific Bot tab (kind `botweb`); without it, the tab the Bot last acted on (kind `browser`). Page text and addresses are page data: text only.
 */
export function BrowserTab({ agentId, pageKey: fixedKey, openUrl, onTakeBack, onTitle }: { agentId: string; tabId?: string; /** A specific Bot tab to show (its BotWebHost key). */ pageKey?: string; /** Open this public address in the Bot's browser once, when the tab mounts. */ openUrl?: string; /** Set for a tab that came from a Browser tab: replaces it with a Browser tab at the Bot's current address. */ onTakeBack?: (url: string) => void | Promise<void>; onTitle?: (title: string) => void }) {
  const { agents, toast, navigate } = useApp()
  const bot: Agent | undefined = agents.find((a) => a.id === agentId)
  const name = bot?.name ?? 'the Bot'
  const [enabled, setEnabled] = useState<boolean | null>(null)
  useEffect(() => { let dead = false; api.plugins(agentId).then((l) => { if (!dead) setEnabled(l.find((p) => p.id === 'boathouse-browser')?.state === 'enabled') }).catch(() => { if (!dead) setEnabled(false) }); return () => { dead = true } }, [agentId])
  const { state, frame, live, send } = useBrowserFeed(agentId, enabled === true)
  useEffect(() => { if (!fixedKey) onTitle?.(state?.title || 'Browser') }, [state?.title, onTitle, fixedKey])
  const opened = useRef(false)
  useEffect(() => {
    if (!openUrl || enabled !== true || opened.current) return
    opened.current = true
    req('POST', `/api/boathouse-browser/${encodeURIComponent(agentId)}/open`, { url: openUrl }).catch((e) => toast(errText(e)))
  }, [openUrl, enabled, agentId, toast])
  const appr = useBrowserApproval(agentId)
  const [steps, setSteps] = useState(false)
  const [info, setInfo] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const [addr, setAddr] = useState<string | null>(null)
  const img = useRef<HTMLImageElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const held = !!state?.held
  // In the desktop app the Bot's page is a real webview (BotWebHost) in its own session, drawn over a slot: this page's stage is that slot, so the owner sees the live page here
  // (no screencast: the webview is the page). View-only (inert) until Take over.
  const { entries, pages } = useBotWeb()
  const mine = entries.filter((e) => e.agentId === agentId)
  const entry = fixedKey ? mine.find((e) => e.key === fixedKey) : state?.desktop ? (mine.find((e) => e.wc !== undefined && `t${e.wc}` === state.tabId) ?? mine.at(-1)) : undefined // the tab the Bot last acted on, else its newest
  const pageKey = entry?.key
  const page = pageKey ? pages[pageKey] : undefined
  useEffect(() => {
    const el = stage.current
    if (!pageKey || !el) return
    setBotWebSlot(pageKey, el)
    return () => { if (botWebSlot(pageKey) === el) setBotWebSlot(pageKey, null) }
  }, [pageKey])
  useEffect(() => { if (!pageKey) return; setBotWebHeld(pageKey, held); return () => setBotWebHeld(pageKey, false) }, [pageKey, held])
  useEffect(() => () => { if (pageKey) setBotWebHover(pageKey, false) }, [pageKey])
  const working = bot?.status === 'working' || bot?.status === 'thinking'
  const acted = !entry || entry.wc === undefined || !state?.tabId || `t${entry.wc}` === state.tabId // the tab the Bot last acted on
  const lines = useMemo(() => foldSteps(state?.steps ?? []), [state?.steps])
  const drawer = steps || !!appr.pend

  const sizeRef = useRef(frame)
  sizeRef.current = frame
  const toPage = useCallback((e: { clientX: number; clientY: number }) => {
    const f = sizeRef.current, el = img.current
    if (!f || !el || !f.w) return null
    return pagePoint({ x: e.clientX, y: e.clientY }, containBox(el.getBoundingClientRect(), f), f)
  }, [])
  const lastMove = useRef(0)
  const mouse = (type: 'move' | 'down' | 'up') => (e: RMouseEvent) => {
    if (!held) return
    const p = toPage(e)
    if (!p) return
    if (type === 'move') { const n = performance.now(); if (n - lastMove.current < 33) return; lastMove.current = n }
    if (type === 'down') stage.current?.focus()
    send({ t: 'mouse', type, x: p.x, y: p.y, button: e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left', clicks: Math.max(1, e.detail), mods: (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0) })
  }
  useEffect(() => { // wheel must be non-passive to keep the page from scrolling the app
    const el = img.current
    if (!el) return
    const h = (e: WheelEvent) => { if (!held) return; e.preventDefault(); const p = toPage(e); if (p) send({ t: 'wheel', x: p.x, y: p.y, dx: e.deltaX, dy: e.deltaY }) }
    el.addEventListener('wheel', h, { passive: false })
    return () => el.removeEventListener('wheel', h)
  }, [held, toPage, send, frame?.w])
  const key = (e: RKeyboardEvent) => {
    if (!held) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') return // the paste event carries the text
    e.preventDefault()
    send(keyMsg({ type: e.type, key: e.key, keyCode: e.keyCode, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }))
  }
  const post = (path: string, body?: unknown) => req('POST', `/api/boathouse-browser/${encodeURIComponent(agentId)}/${path}`, body).catch((e) => toast(errText(e)))
  // Stop ends the run and the page becomes yours: the same hold Take over starts.
  // The hold goes on once the run has really ended: the run's own teardown would release an earlier one.
  const [taking, setTaking] = useState(false)
  useEffect(() => { if (taking && !working) { send({ t: 'control', on: true }); setTaking(false) } }, [taking, working, send])
  const stop = () => { api.interrupt(agentId).then(() => setTaking(true)).catch((e) => toast(errText(e))) }
  const nav = (op: 'back' | 'forward' | 'reload') => { const c = pageKey ? botWebCtl(pageKey) : undefined; if (c) c[op](); else send({ t: 'nav', op }) }

  if (enabled === false) return (
    <div className="bt bt-empty" role="status">
      <strong>Browser is off</strong>
      <p>The Boathouse browser is a separate Chrome that only {name} uses, with its own profile. It is off until you turn it on in Apps, and it only opens public sites.</p>
      <button type="button" className="bt-btn" onClick={() => { openAppNext('boathouse-browser'); emit('apps:open'); navigate('apps') }}>Open Apps</button>
    </div>
  )
  const url = page?.url || state?.url || ''
  const addrP = addrParts(url)
  const chip = state ? allowChip(state) : null
  const canBack = state?.desktop ? !!page?.canBack : !!state?.canBack, canFwd = state?.desktop ? !!page?.canForward : !!state?.canForward
  const driving = working && !held && acted
  const face = bot ? <Avatar agent={bot} size={20} /> : null
  return (
    <div className={`bt bot-scope${onTakeBack ? ' handed' : ''}`} style={botStyleOf(bot)}>
      <div ref={bar} className="bt-toolbar" role="toolbar" aria-label="Browser">
        <Tip label={held ? 'Back' : 'Take over to navigate'}><button type="button" className="bt-icon" aria-label="Back" disabled={!held || !canBack} onClick={() => nav('back')}><span className="flip"><Icon name="chevron" size={14} /></span></button></Tip>
        <Tip label={held ? 'Forward' : 'Take over to navigate'}><button type="button" className="bt-icon" aria-label="Forward" disabled={!held || !canFwd} onClick={() => nav('forward')}><Icon name="chevron" size={14} /></button></Tip>
        <Tip label={held ? 'Reload' : 'Take over to navigate'}><button type="button" className="bt-icon" aria-label="Reload" disabled={!held} onClick={() => nav('reload')}><Icon name="routines" size={14} /></button></Tip>
        <form className="bt-addr" onSubmit={(e) => { e.preventDefault(); const u = typedUrl(addr ?? ''); if (!u) { toast('That is not a web address'); return } send({ t: 'nav', op: 'go', url: u }); setAddr(null) }}>
          <span className={`bt-lock${addrP.secure ? ' ok' : ''}`}><Icon name="lock" size={12} /></span>
          {held && !state?.desktop
            ? <input aria-label="Address" value={addr ?? url} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setAddr(e.target.value)} onBlur={() => setAddr(null)} spellCheck={false} />
            : <span className="bt-addr-text truncate" title={url}>{url ? <><strong>{addrP.host}</strong><span>{addrP.rest}</span></> : <span>{state?.running || state?.desktop ? 'Blank page' : 'Not open'}</span>}</span>}
        </form>
        {onTakeBack && <Tip label="Open this page in your own browser again, with your logins"><button type="button" className="bt-btn quiet" onClick={() => onTakeBack(url)}>Back to my browser</button></Tip>}
        <div className={`bt-ctl${held ? ' you' : ''}`} role="group" aria-label="Control">
          {held ? <>
            <span className="bt-ctl-t">You have control</span>
            <button type="button" className="bt-btn" onClick={() => send({ t: 'control', on: false })}>Give back</button>
          </> : <>
            {face}
            <span className="bt-ctl-t">{state?.handoff ? `${name} needs you here` : driving ? `${name} is driving` : `${name}’s tab`}</span>
            <button type="button" className="bt-btn" disabled={!state?.running || !live} onClick={() => send({ t: 'control', on: true })}>Take over</button>
            {driving && <Tip label={`Stop ${name}`}><button type="button" className="bt-icon" aria-label={`Stop ${name}`} onClick={stop}><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="2" fill="currentColor" /></svg></button></Tip>}
          </>}
        </div>
        <button type="button" className={`bt-btn steps${drawer ? ' on' : ''}`} aria-expanded={drawer} onClick={() => setSteps((v) => !v)}>Steps{lines.length > 0 && <span className="bt-count">{lines.length}</span>}</button>
        <Tip label="About this browser"><button type="button" className={`bt-icon${info ? ' on' : ''}`} aria-label="About this browser" aria-expanded={info} onClick={() => setInfo((v) => !v)}><Icon name="info" size={16} /></button></Tip>
        {info && <AboutPop name={name} chip={chip} anchor={bar.current} desktop={!!state?.desktop} onClose={() => setInfo(false)} />}
      </div>
      <div className="bt-body">
        <div className="bt-main">
          <div ref={stage} className={`bt-stage${held ? ' held' : ''}`} tabIndex={held ? 0 : -1} onKeyDown={key} onKeyUp={key} aria-label={held ? 'Page: you are driving' : 'Page: view only'}
            onPointerEnter={() => pageKey && setBotWebHover(pageKey, true)} onPointerLeave={() => pageKey && setBotWebHover(pageKey, false)}
            onPaste={(e) => { if (!held) return; const t = e.clipboardData.getData('text/plain'); if (t) { e.preventDefault(); send({ t: 'text', text: t }) } }}>
            {!state?.desktop && state?.running && frame
              ? <img ref={img} alt={`${name}'s browser`} className="bt-frame" draggable={false} src={`data:image/jpeg;base64,${frame.data}`} onMouseMove={mouse('move')} onMouseDown={mouse('down')} onMouseUp={mouse('up')} onContextMenu={(e) => { if (held) e.preventDefault() }} />
              : pageKey ? null : <div className="bt-empty inner">
                {!live || !state ? <p>Connecting…</p> : state.desktop ? <p>{name} has not opened a page yet. Its pages show here as tabs.</p> : state.running ? <p>Waiting for the page…</p> : <>
                  <strong>{name}&apos;s browser is not open</strong>
                  <p>It opens the first time {name} needs a website. You can also open it now and browse alongside.</p>
                  <button type="button" className="bt-btn" onClick={() => void post('open')}>Start browser</button>
                </>}
              </div>}
          </div>
        </div>
        {drawer && (
          <aside className="bt-drawer" aria-label="Steps">
            <div className="bt-dhead"><span className="bt-dt truncate">Steps · {name}</span><button type="button" className="bt-icon sm" aria-label="Close Steps" onClick={() => setSteps(false)}><Icon name="x" size={12} /></button></div>
            <div className="bt-dbody">
              {appr.pend && <ApprovalPanel a={appr.pend} body={appr.body} pres={appr.pres} bot={name} done={appr.load} agentId={agentId} />}
              {lines.length === 0
                ? <p className="bt-muted">No steps yet. They appear as {name} uses the browser.</p>
                : <ol className="bt-steps">{lines.map((l) => <li key={l.id} className={`bt-step ${l.state === 'error' ? 'err' : l.state === 'current' ? (working && !held ? 'cur' : 'paused') : 'done'}`}><span className="bt-dot" /><span className="bt-step-t">{l.text}</span>{l.n > 1 && <span className="bt-rep">×{l.n}</span>}</li>)}</ol>}
            </div>
            <div className="bt-dfoot"><div className="bt-muted">Repeated steps are folded into one line.</div></div>
          </aside>
        )}
      </div>
    </div>
  )
}
