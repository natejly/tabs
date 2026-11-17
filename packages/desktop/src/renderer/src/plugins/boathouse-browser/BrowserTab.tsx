import { containBox, keyMsg, pagePoint, type Agent, type EntryBody, type PendingApproval, type Presentation } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent } from 'react'
import { api, errText, req } from '../../api'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { Icon } from '../../components/icons'
import { approvalErr } from '../../components/entries/ApprovalCardView'
import { ApprovalCard } from '../../components/entries/ApprovalCard'
import { useApp } from '../../context'
import { browserWho } from '../../lib/webTab'
import { botStyleOf } from '../../lib/botColor'
import { emit } from '../../lib/bus'
import { singleFlight } from '../../lib/singleFlight'
import { pageUpload } from '../../lib/pageContext'
import { addrParts, allowChip, statusLine, statusWord, stepsTitle, typedUrl, type BrowserState } from '../../lib/browserTab'
import { useBrowserFeed } from '../../lib/browserFeed'
import { botWebSlot, setBotWebHeld, setBotWebSlot, useBotWeb } from '../../lib/botWeb'
import { openAppNext } from '../../lib/tour'
import { useEvents } from '../../useEvents'
import { Tip } from '../../ui'
import './browsertab.css'

type Approval = Extract<EntryBody, { kind: 'approval' }>
const SUGGEST = ['Summarize this page', 'What should I check here?']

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

/**
 * The workbench Browser tab: the Bot's own browser, live. Frames arrive over the plugin's socket; the owner's mouse and keys go back
 * only while "Take over" is on (the Bot's tool calls are held by the same switch). Mounted by the side panel (PanelItem `browser`) and the
 * workspace tab strip (kind `browser`). Page text and addresses are page data: drawn as text, never acted on.
 */
export function BrowserTab({ agentId, openUrl, onTakeBack, onTitle }: { agentId: string; tabId?: string; /** Open this public address in the Bot's browser once, when the tab mounts. */ openUrl?: string; /** Set for a tab that came from a Browser tab: replaces it with a Browser tab at the Bot's current address. */ onTakeBack?: (url: string) => void | Promise<void>; onTitle?: (title: string) => void }) {
  const { agents, toast, navigate } = useApp()
  const bot: Agent | undefined = agents.find((a) => a.id === agentId)
  const name = bot?.name ?? 'the Bot'
  const [enabled, setEnabled] = useState<boolean | null>(null)
  useEffect(() => { let dead = false; api.plugins(agentId).then((l) => { if (!dead) setEnabled(l.find((p) => p.id === 'boathouse-browser')?.state === 'enabled') }).catch(() => { if (!dead) setEnabled(false) }); return () => { dead = true } }, [agentId])
  const { state, frame, live, send } = useBrowserFeed(agentId, enabled === true)
  useEffect(() => { onTitle?.(state?.title || 'Browser') }, [state?.title, onTitle])
  const opened = useRef(false)
  useEffect(() => {
    if (!openUrl || enabled !== true || opened.current) return
    opened.current = true
    req('POST', `/api/boathouse-browser/${encodeURIComponent(agentId)}/open`, { url: openUrl }).catch((e) => toast(errText(e)))
  }, [openUrl, enabled, agentId, toast])
  const appr = useBrowserApproval(agentId)
  const root = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false) // a side panel is slim: the drawer then overlays the page and starts closed
  const [drawerPref, setDrawerPref] = useState<boolean | null>(null)
  useEffect(() => {
    const el = root.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setNarrow(e!.contentRect.width < 760))
    ro.observe(el)
    return () => ro.disconnect()
  }, [enabled])
  const [q, setQ] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const [addr, setAddr] = useState<string | null>(null)
  const img = useRef<HTMLImageElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const held = !!state?.held
  // In the desktop app the Bot's page is a real webview (BotWebHost) in its own session, drawn over a slot: this page's stage is that slot, so the owner sees the live page here
  // (no screencast: the webview is the page). The tab the Bot last acted on; view-only (inert) until Take over, same as the page's own Stage item.
  const { entries } = useBotWeb()
  const mine = entries.filter((e) => e.agentId === agentId)
  const pageKey = state?.desktop ? (mine.find((e) => e.wc !== undefined && `t${e.wc}` === state.tabId) ?? mine.at(-1))?.key : undefined // the tab the Bot last acted on, else its newest
  useEffect(() => {
    const el = stage.current
    if (!pageKey || !el) return
    setBotWebSlot(pageKey, el)
    return () => { if (botWebSlot(pageKey) === el) setBotWebSlot(pageKey, null) }
  }, [pageKey])
  useEffect(() => { if (!pageKey) return; setBotWebHeld(pageKey, held); return () => setBotWebHeld(pageKey, false) }, [pageKey, held])
  const drawer = drawerPref ?? (!narrow || !!appr.pend)
  const setDrawer = (f: (d: boolean) => boolean) => setDrawerPref(f(drawer))
  const word = statusWord(bot?.status, state, !!appr.pend)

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
  const doAsk = async (text: string) => {
    const question = text.trim(), url = state?.url ?? ''
    if (!question || !url) return
    try {
      // The page rides on the message as a web attachment (a chip in the owner's bubble, a fenced data block for the Bot); the screenshot is an ordinary image.
      const images = frame ? [{ mediaType: 'image/jpeg', dataBase64: frame.data }] : undefined
      const up = pageUpload({ title: state?.title ?? '', url })!
      const ref = await api.uploadAttachment(agentId, new File([up.file.body], up.file.name, { type: 'text/plain' }), undefined, up.web)
      await api.sendPrompt(agentId, question, images, [ref.id])
      setAsked(question); setQ('')
    } catch (e) { toast(errText(e)) }
  }
  // Enter, a click and a suggestion all land here, and the field only clears after the upload and send finish: one send at a time.
  const askRef = useRef(doAsk); askRef.current = doAsk
  const ask = useMemo(() => singleFlight((t: string) => askRef.current(t)), [])

  if (enabled === false) return (
    <div ref={root} className="bt bt-empty" role="status">
      <strong>Browser is off</strong>
      <p>The Boathouse browser is a separate Chrome that only {name} uses, with its own profile. It is off until you turn it on in Apps, and it only opens public sites.</p>
      <button type="button" className="bt-btn" onClick={() => { openAppNext('boathouse-browser'); emit('apps:open'); navigate('apps') }}>Open Apps</button>
    </div>
  )
  const addrP = addrParts(state?.url ?? '')
  const chip = state ? allowChip(state) : null
  const barText = held ? `You are driving. ${name} is paused.` : state?.handoff ? `${name} needs you here. Take over, then hand back.` : `${name} is driving · clicks paused`
  const driving = !held && !state?.handoff // the Bot has the page: the banner pulses in its color
  const drive = <>
    {onTakeBack && <Tip label="Open this address as a page of your own again"><button type="button" className="bt-btn primary" onClick={() => onTakeBack(state?.url ?? '')}>Take back</button></Tip>}
    {/* Take back returns the page to your Browser tab; Take over grabs the Bot's own browser. Different actions, so both stay. */}
    <button type="button" className={`bt-btn${held && !onTakeBack ? ' primary' : ''}`} disabled={!state?.running} onClick={() => send({ t: 'control', on: !held })}>{held ? (onTakeBack ? 'Hand back' : `Hand back to ${name}`) : 'Take over'}</button>
  </>
  return (
    <div ref={root} className={`bt bot-scope${narrow ? ' narrow' : ''}${onTakeBack ? ' handed' : ''}`} style={botStyleOf(bot)}>
      <div className="bt-toolbar" role="toolbar" aria-label="Browser">
        <Tip label={held ? 'Back' : 'Take over to navigate'}><button type="button" className="bt-icon" aria-label="Back" disabled={!held || !state?.canBack} onClick={() => send({ t: 'nav', op: 'back' })}><span className="flip"><Icon name="chevron" size={14} /></span></button></Tip>
        <Tip label={held ? 'Forward' : 'Take over to navigate'}><button type="button" className="bt-icon" aria-label="Forward" disabled={!held || !state?.canForward} onClick={() => send({ t: 'nav', op: 'forward' })}><Icon name="chevron" size={14} /></button></Tip>
        <Tip label={held ? 'Reload' : 'Take over to navigate'}><button type="button" className="bt-icon" aria-label="Reload" disabled={!held} onClick={() => send({ t: 'nav', op: 'reload' })}><Icon name="routines" size={14} /></button></Tip>
        <form className="bt-addr" onSubmit={(e) => { e.preventDefault(); const u = typedUrl(addr ?? ''); if (!u) { toast('That is not a web address'); return } send({ t: 'nav', op: 'go', url: u }); setAddr(null) }}>
          <span className={`bt-lock${addrP.secure ? ' ok' : ''}`}><Icon name="lock" size={12} /></span>
          {held
            ? <input aria-label="Address" value={addr ?? state?.url ?? ''} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setAddr(e.target.value)} onBlur={() => setAddr(null)} spellCheck={false} />
            : <span className="bt-addr-text truncate" title={state?.url}>{state?.url ? <><strong>{addrP.host}</strong><span>{addrP.rest}</span></> : <span>{state?.running ? 'Blank page' : 'Not open'}</span>}</span>}
          {chip && <span className={`bt-chip ${chip === 'Allowed site' ? 'ok' : ''}`}>{chip}</span>}
          <span className="bt-chip bot"><span className="bt-dotc" aria-hidden="true" />{browserWho('bot', name)}</span>
        </form>
        {!drawer && drive}
        <Tip label="Side panel"><button type="button" className={`bt-icon${drawer ? ' on' : ''}`} aria-label="Side panel" aria-pressed={drawer} onClick={() => setDrawer((d) => !d)}><Icon name="panel" size={14} /></button></Tip>
      </div>
      <div className="bt-body">
        <div className="bt-main">
          {state?.running && <div className={`bt-bar${held ? ' you' : ''}`} role="status">{driving && <span className="bt-pulse" aria-hidden="true" />}{barText}</div>}
          <div ref={stage} className={`bt-stage${held ? ' held' : ''}`} tabIndex={held ? 0 : -1} onKeyDown={key} onKeyUp={key} aria-label={held ? 'Page: you are driving' : 'Page: view only'}
            onPaste={(e) => { if (!held) return; const t = e.clipboardData.getData('text/plain'); if (t) { e.preventDefault(); send({ t: 'text', text: t }) } }}>
            {state?.running && frame
              ? <img ref={img} alt={`${name}'s browser`} className="bt-frame" draggable={false} src={`data:image/jpeg;base64,${frame.data}`} onMouseMove={mouse('move')} onMouseDown={mouse('down')} onMouseUp={mouse('up')} onContextMenu={(e) => { if (held) e.preventDefault() }} />
              : <div className="bt-empty inner">
                {!live || !state ? <p>Connecting…</p> : state.desktop ? <p>{name}&apos;s browser is open as tabs in this window.</p> : state.running ? <p>Waiting for the page…</p> : <>
                  <strong>{name}&apos;s browser is not open</strong>
                  <p>It opens the first time {name} needs a website. You can also open it now and browse alongside.</p>
                  <button type="button" className="bt-btn" onClick={() => void post('open')}>Start browser</button>
                </>}
              </div>}
          </div>
        </div>
        {drawer && <Drawer drive={drive} name={name} bot={bot} state={state} word={word} held={held} appr={appr} q={q} setQ={setQ} asked={asked} ask={(t) => void ask(t)} canAsk={!!state?.running && !!state.url}
          />}
      </div>
    </div>
  )
}

function Drawer({ drive, name, bot, state, word, held, appr, q, setQ, asked, ask, canAsk }: {
  drive: React.ReactNode; name: string; bot?: Agent; state?: BrowserState; word: string; held: boolean; appr: ReturnType<typeof useBrowserApproval>; q: string; setQ(v: string): void; asked: string | null; ask(t: string): void; canAsk: boolean
}) {
  const steps = state?.steps ?? []
  const waiting = !!appr.pend
  return (
    <aside className="bt-drawer" aria-label={`${name} side panel`}>
      <div className="bt-dhead">
        <BotCrewmate agent={{ id: bot?.id, name, avatar: bot?.avatar, isMain: bot?.isMain, status: bot?.status }} size={30} />
        <div className="grow"><div className="bt-name truncate">{name}</div><div className="bt-sub">{statusLine(word as never, held)}</div></div>
        {drive}
      </div>
      <div className="bt-dbody">
        {/* ponytail: past steps only. A "now / next" plan needs the Bot to publish one (nothing does yet); add rows here when it can. */}
        <div className="bt-kicker">{stepsTitle(name, held)}</div>
        {steps.length === 0
          ? <p className="bt-muted">No steps yet. They appear as {name} uses the browser.</p>
          : <ol className="bt-steps">{steps.map((s, i) => {
            const last = i === steps.length - 1
            const kind = s.state === 'error' ? 'err' : s.state === 'current' ? (waiting ? 'wait' : held ? 'paused' : 'cur') : 'done'
            return (
              <li key={s.id} className={`bt-step ${kind}`}>
                <span className="bt-dot" /><span className={`bt-rail${last ? ' last' : ''}`} />
                <div><div className="bt-step-t">{s.text}</div>{s.state === 'current' && (waiting ? <div className="bt-step-s">Waiting for your approval</div> : held ? <div className="bt-step-s">Waiting while you drive</div> : state?.handoff ? <div className="bt-step-s">Waiting for you</div> : null)}</div>
              </li>
            )
          })}</ol>}
        {appr.pend && <ApprovalPanel a={appr.pend} body={appr.body} pres={appr.pres} bot={name} done={appr.load} agentId={bot?.id ?? ''} />}
        {held && <div className="bt-younote">You are driving. {name} stays quiet and keeps its place, and picks up from the last step when you hand back.</div>}
        {asked && <div className="bt-asked"><div className="bt-q">{asked}</div><div className="bt-muted">Sent to your chat with {name}. The answer shows there.</div></div>}
      </div>
      {!waiting && <div className="bt-dfoot"> {/* a pending card owns the drawer: the Approve buttons must never scroll out of a short window */}
        <div className="bt-sug">{SUGGEST.map((s) => <button key={s} type="button" className="bt-chipbtn" disabled={!canAsk} onClick={() => ask(s)}>{s}</button>)}</div>
        <span className="bt-chip bt-pagechip">About this page</span>
        <form className="bt-ask" onSubmit={(e) => { e.preventDefault(); ask(q) }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Ask ${name}…`} aria-label={`Ask ${name} about this page`} disabled={!canAsk} />
          <button type="submit" className="bt-send" aria-label="Send" disabled={!canAsk || !q.trim()}><Icon name="send" size={14} /></button>
        </form>
        <div className="bt-muted">Your question and this page go to your main chat with {name}.</div>
      </div>}
    </aside>
  )
}
