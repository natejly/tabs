import { containBox, keyMsg, pagePoint, type Agent, type EntryBody, type PendingApproval } from '@boathouse/protocol'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent } from 'react'
import { useStreamActive } from '../../components/KeepAlive'
import { api, errText, req } from '../../api'
import { actionOf, pendingForTab, draftEdits, draftOf, refLabels, wantsTo, clearDone, useBrowserStates } from '../../lib/browserStates'
import { refreshPending, usePendingApprovals } from '../../lib/botApprovals'
import { useCloseItem } from '../../components/useCloseItem'
import { Icon } from '../../components/icons'
import { approvalErr } from '../../components/entries/ApprovalCardView'
import { useApp } from '../../context'
import { botStyleOf } from '../../lib/botColor'
import { emit } from '../../lib/bus'
import { addrParts, allowChip, typedUrl } from '../../lib/browserTab'
import { foldSteps, isHeldTab, wantsFromStep } from '../../lib/browserTabs'
import { useBrowserFeed } from '../../lib/browserFeed'
import { useOwnerDriving } from '../../lib/ownerDriving'
import { FloatButton } from '../../components/FloatingPreview'
import { botWebCtl, claimBotWebSlot, setBotWebHeld, setBotWebPicking, useBotWeb } from '../../lib/botWeb'
import { LayerPortal } from '../../components/BotWebHost'
import { AddressBar } from '../../components/AddressBar'
import { openAppNext } from '../../lib/tour'
import { useEvents } from '../../useEvents'
import { Avatar, Button, Tip } from '../../ui'
import { t } from '../../../../shared/i18n'
import './browsertab.css'
import { answerAsk, askFor } from './asks'

type Approval = Extract<EntryBody, { kind: 'approval' }>

/** The oldest approval this Bot has waiting, plus the transcript entry that carries its plain-words detail and any draft (never invented here). */
function useApprovalBar(agentId: string, tab: string | undefined, acted: boolean) {
  const pend = pendingForTab(usePendingApprovals(), agentId, tab, acted) // the one waiting on this tab (an approval that names no tab belongs to the tab the Bot last acted on)
  const [pres, setPres] = useState<Record<string, Approval | undefined>>({})
  const [labels, setLabels] = useState<Record<string, string>>({}) // element names from the Bot's latest read of the page
  const id = pend?.approvalId
  useEffect(() => { // the entry may have arrived before this tab was open: read it from the transcript
    if (!id) return
    let dead = false
    api.transcript(agentId, undefined, 40).then((r) => {
      if (dead) return
      const e = r.entries.find((x) => x.body.kind === 'approval' && x.body.approvalId === id)
      if (e) setPres((p) => ({ ...p, [id]: e.body as Approval }))
      const read = [...r.entries].reverse().find((x) => x.body.kind === 'tool_call' && x.body.name === 'boathouse_browser' && /snapshotId/.test(x.body.output ?? ''))
      setLabels(read && read.body.kind === 'tool_call' ? refLabels(read.body.output) : {})
    }).catch(() => {})
    return () => { dead = true }
  }, [id, agentId])
  useEvents({
    enabled: useStreamActive(),
    agentId,
    onMessage: (m) => {
      if (m.channel !== 'entry' || m.data.agentId !== agentId || m.data.body.kind !== 'approval') return
      const b = m.data.body
      setPres((p) => ({ ...p, [b.approvalId]: b }))
      refreshPending()
    },
  }, [agentId])
  return { pend, body: id ? pres[id] : undefined, labels }
}

/**
 * The inline bar under the toolbar while the Bot waits on you: "<Bot> wants to ..." with Deny / Allow, or, when the approval already carries a drafted message,
 * the draft with Edit / Send. It resolves the same approval as the chat card; either place works.
 */
export function ApprovalBar({ name, pend, body, step, site, labels }: { name: string; pend: PendingApproval; body?: Approval; /** The step the Bot is on ("Clicked Add to cart") and the site it is on, and the names of the page's elements: the plainest words for what it asks. */ step?: string; site?: string; labels?: Record<string, string> }) {
  const draft = draftOf(body)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(draft?.body ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setText(draft?.body ?? ''); setEditing(false); setErr(null) }, [pend.approvalId]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (r: 'allow-once' | 'deny') => {
    setBusy(true); setErr(null)
    const edits = r === 'allow-once' && draft && text !== draft.body ? draftEdits(draft, text) : undefined
    api.resolveApproval(pend.approvalId, r, pend.actionHash, edits).then(refreshPending).catch((e) => setErr(approvalErr(e))).finally(() => setBusy(false))
  }
  const said = actionOf(body?.presentation?.fields, labels) // the approval's own action row: "click Add to cart" on "127.0.0.1"
  const act = said?.action ?? (step ? wantsFromStep(step) : null)
  const own = wantsTo(pend, body?.presentation?.title)
  const line = draft ? `${name} drafted a message${draft.to.length ? ` to ${draft.to.join(', ')}` : ''}` : act ? `${name} wants to ${act}${said?.site ?? site ? ` on ${said?.site ?? site}` : ''}` : own ? `${name} wants to ${own}` : `${name} is waiting for you`
  return (
    <div className="bt-need" role="group" aria-label={`${name} needs you`} data-draft={draft ? '' : undefined}>
      <div className="bt-need-t">
        <span className="truncate">{line}</span>
        {draft && !editing && <span className="bt-need-s truncate" title={draft.body}>{draft.subject ? `${draft.subject}: ` : ''}{draft.body.replace(/\s+/g, ' ')}</span>}
        {draft && editing && <input className="bt-need-in" aria-label={t('Edit the draft')} value={text} onChange={(e) => setText(e.target.value)} autoFocus />}
        {err && <span className="bt-need-e" role="alert">{err}</span>}
      </div>
      {draft
        ? <button type="button" className="bt-btn" disabled={busy} aria-pressed={editing} onClick={() => setEditing((v) => !v)}>{t('Edit')}</button>
        : <button type="button" className="bt-btn" disabled={busy} onClick={() => go('deny')}>{t('Deny')}</button>}
      <button type="button" className="bt-btn primary" disabled={busy} onClick={() => go('allow-once')}>{draft ? t('Send') : t('Allow')}</button>
    </div>
  )
}

/** The popover behind ⓘ: what "Asks first" and "its own logins" meant as chips, in plain words. */
function AboutPop({ name, chip, onClose, anchor, desktop, actions }: { name: string; chip: string | null; onClose(): void; anchor: HTMLElement | null; desktop: boolean; /** Take over and Stop, offered here while a draft bar owns the "needs you" prompt. */ actions?: { takeOver(): void; stop(): void; canTake: boolean } }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: PointerEvent) => { const t = e.target as Element; if (!ref.current?.contains(t) && !t.closest?.('[aria-label="About this browser"]')) onClose() } // the ⓘ button itself toggles
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key, true); window.addEventListener('blur', onClose) // a click in the page moves focus to its webview
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', onClose) }
  }, [anchor, onClose])
  const body = (
    <div ref={ref} className="bt-pop" role="dialog" aria-label={t('About this browser')}>
      <div className="bt-pop-t">{t('{name}’s browser', { name })}</div>
      <div className="bt-pop-r"><strong>{t('Its own logins.')}</strong> {t('{name} never sees the sites you are signed in to, unless you hand it a page.', { name })}</div>
      <div className="bt-pop-r"><strong>{t('Asks first.')}</strong> {t('{name} checks with you before it buys, sends or signs in.', { name })}</div>
      {chip === 'Allowed site' && <div className="bt-pop-r"><strong>{t('Allowed site.')}</strong> {t('You allowed this site, so {name} can work here without asking each time.', { name })}</div>}
      {actions && <div className="bt-pop-r"><Button size="sm" disabled={!actions.canTake} onClick={() => { onClose(); actions.takeOver() }}>{t('Take over')}</Button> <Button size="sm" onClick={() => { onClose(); actions.stop() }}>{t('Stop {name}', { name })}</Button></div>}
    </div>
  )
  return desktop ? <LayerPortal anchor={anchor}>{body}</LayerPortal> : body
}

/**
 * A Bot's page on the Stage: the live page fills the area under one toolbar. On the desktop the page is a real webview (BotWebHost) drawn over this page's stage;
 * elsewhere frames arrive over the plugin's socket and the owner's mouse and keys go back only while "Take over" is on (the Bot's tool calls are held by the same
 * switch). `pageKey`: a specific Bot tab (kind `botweb`); without it, the tab the Bot last acted on (kind `browser`). Page text and addresses are page data: text only.
 */
export function BrowserTab({ agentId, tabId, pageKey: fixedKey, openUrl, onTakeBack, onTitle }: { agentId: string; /** The Stage item this page is, for its Done state. */ tabId?: string; /** A specific Bot tab to show (its BotWebHost key). */ pageKey?: string; /** Open this public address in the Bot's browser once, when the tab mounts. */ openUrl?: string; /** Set for a tab that came from a Browser tab: replaces it with a Browser tab at the Bot's current address. */ onTakeBack?: (url: string) => void | Promise<void>; onTitle?: (title: string) => void }) {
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
  const { done } = useBrowserStates()
  const close = useCloseItem()
  const [tell, setTell] = useState('')
  const [steps, setSteps] = useState(false)
  const [info, setInfo] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const [addr, setAddr] = useState<string | null>(null)
  const img = useRef<HTMLImageElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  // In the desktop app the Bot's page is a real webview (BotWebHost) in its own session, drawn over a slot: this page's stage is that slot, so the owner sees the live page here
  // (no screencast: the webview is the page). View-only (inert) until Take over.
  const { entries, pages, picking } = useBotWeb()
  const mine = entries.filter((e) => e.agentId === agentId)
  // The page follows the tab the Bot last acted on, except while you are using the page shown: a Bot read or tab switch elsewhere must not park it mid-typing.
  const shownWc = useRef<number | undefined>(undefined)
  const youHere = useOwnerDriving(shownWc.current)
  const followed = state?.desktop ? (mine.find((e) => e.wc !== undefined && `t${e.wc}` === state.tabId) ?? mine.at(-1)) : undefined // the tab the Bot last acted on, else its newest
  const entry = fixedKey ? mine.find((e) => e.key === fixedKey) : (youHere ? mine.find((e) => e.wc === shownWc.current) : undefined) ?? followed
  shownWc.current = entry?.wc
  const pageKey = entry?.key
  const youOn = youHere
  // Control is per tab: this page is held when its own relay id is in the Bot's held list (a hold with no tab known reads as the tab the Bot last acted on).
  const relayTab = entry?.wc !== undefined ? `t${entry.wc}` : undefined
  const held = isHeldTab(state, relayTab, live)
  const ctl = useCallback((on: boolean) => send({ t: 'control', on, ...(relayTab ? { tab: relayTab } : {}) }), [send, relayTab])
  const page = pageKey ? pages[pageKey] : undefined
  useEffect(() => {
    const el = stage.current
    if (!pageKey || !el) return
    return claimBotWebSlot(pageKey, el) // one owner per slot: unmounting releases only this view's claim
  }, [pageKey])
  const who = useId()
  useEffect(() => { if (!pageKey) return; setBotWebHeld(pageKey, held, who); return () => setBotWebHeld(pageKey, false, who) }, [pageKey, held, who])
  const working = bot?.status === 'working' || bot?.status === 'thinking'
  const acted = !entry || entry.wc === undefined || !state?.tabId || `t${entry.wc}` === state.tabId // the tab the Bot last acted on
  const appr = useApprovalBar(agentId, relayTab, acted)
  const lines = useMemo(() => foldSteps(state?.steps ?? []), [state?.steps])
  const drawer = steps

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
  useEffect(() => { if (taking && !working && live) { ctl(true); setTaking(false) } }, [taking, working, live, ctl]) // not while the feed is down: the hold would go nowhere and be forgotten
  const stop = () => { api.interrupt(agentId).then(() => setTaking(true)).catch((e) => toast(errText(e))) }
  const nav = (op: 'back' | 'forward' | 'reload') => { const c = pageKey ? botWebCtl(pageKey) : undefined; if (c) c[op](); else send({ t: 'nav', op }) }

  if (enabled === false) return (
    <div className="bt bt-empty" role="status">
      <strong>{t('Browser is off')}</strong>
      <p>{t('The Tabs browser is a separate Chrome that only {name} uses, with its own profile. It is off until you turn it on in Apps, and it only opens public sites.', { name })}</p>
      <button type="button" className="bt-btn" onClick={() => { openAppNext('boathouse-browser'); emit('apps:open'); navigate('apps') }}>{t('Open Apps')}</button>
    </div>
  )
  const url = page?.url || state?.url || ''
  const addrP = addrParts(url)
  const chip = state ? allowChip(state) : null
  const canBack = state?.desktop ? !!page?.canBack : !!state?.canBack, canFwd = state?.desktop ? !!page?.canForward : !!state?.canForward
  const ask = live ? askFor(state, relayTab) : undefined // a handoff waiting on this tab
  const needs = !!appr.pend || !!ask // the Bot waits on you in this tab
  const drafting = !!appr.pend && !held && !!draftOf(appr.body) // the draft bar answers it
  const driving = working && !held && acted && !ask
  const answer = (action: 'done' | 'skip') => void answerAsk(agentId, ask!.id, action).catch((e) => toast(errText(e)))
  const you = youOn && driving // using the page the Bot is on: it waits
  const isDone = !!tabId && !!done[tabId] && !held && !working && !needs
  const face = bot ? <Avatar agent={bot} size={20} /> : null
  return (
    <div className={`bt bot-scope${onTakeBack ? ' handed' : ''}`} style={botStyleOf(bot)}>
      <div ref={bar} className="bt-toolbar" role="toolbar" aria-label={t('Browser')}>
        <Tip label={held ? t('Back') : t('Take over to navigate')}><button type="button" className="bt-icon" aria-label={t('Back')} disabled={!held || !canBack} onClick={() => nav('back')}><span className="flip"><Icon name="chevron" size={14} /></span></button></Tip>
        <Tip label={held ? t('Forward') : t('Take over to navigate')}><button type="button" className="bt-icon" aria-label={t('Forward')} disabled={!held || !canFwd} onClick={() => nav('forward')}><Icon name="chevron" size={14} /></button></Tip>
        <Tip label={held ? t('Reload') : t('Take over to navigate')}><button type="button" className="bt-icon" aria-label={t('Reload')} disabled={!held} onClick={() => nav('reload')}><Icon name="routines" size={14} /></button></Tip>
        <AddressBar value={held && !state?.desktop ? (addr ?? url) : url} {...(url ? { page: url } : {})} readOnly={!(held && !state?.desktop)} label={t('Address and search bar')}
          placeholder={url ? '' : state?.running || state?.desktop ? t('Blank page') : t('Not open')}
          onChange={(v) => setAddr(v)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const u = typedUrl(addr ?? ''); if (!u) { toast(t('That is not a web address')); return } send({ t: 'nav', op: 'go', url: u }); setAddr(null) } else if (e.key === 'Escape') { setAddr(null); e.currentTarget.blur() } }} />
        {onTakeBack && <Tip label={t('Open this page in your own browser again, with your logins')}><button type="button" className="bt-btn quiet" onClick={() => onTakeBack(url)}>{t('Back to my browser')}</button></Tip>}
        {/* One prompt per waiting page: while the draft bar (Edit / Send) is showing it is the prompt, and Take over and Stop move into the ⓘ popover. */}
        {state?.desktop && pageKey && <Button variant={picking[pageKey] ? 'secondary' : 'ghost'} icon="pick" aria-label={t('Point at an element')} aria-pressed={!!picking[pageKey]} tip={picking[pageKey] ? 'Stop pointing (Esc)' : 'Point at an element'} disabled={!url || entry?.wc === undefined} onClick={() => setBotWebPicking(pageKey, !picking[pageKey])} />}
        {state?.desktop && tabId && <FloatButton id={tabId} />}
        {!drafting && <div className={`bt-ctl${held ? ' you' : needs ? ' needs' : isDone ? ' done' : ''}`} role="group" aria-label={t('Control')}>
          {held ? <>
            <span className="bt-ctl-t">{t('You\'re driving')}</span>
            {ask ? <><button type="button" className="bt-btn primary" onClick={() => answer('done')}>{t('I\'m done')}</button><button type="button" className="bt-btn" onClick={() => answer('skip')}>{t('Skip')}</button></>
              : <button type="button" className="bt-btn" onClick={() => ctl(false)}>{t('Give back')}</button>}
          </> : isDone ? <>
            <span className="bt-done" role="img" aria-label={t('Done')}><Icon name="check" size={10} /></span>
            <span className="bt-ctl-t">{t('Done')}</span><span className="bt-muted">·</span>
            <button type="button" className="bt-btn" onClick={() => clearDone(tabId!)}>{t('Keep tab')}</button>
            <button type="button" className="bt-btn" onClick={() => close(tabId!)}>{t('Close')}</button>
          </> : <>
            {needs ? <span className="bt-needs-dot" aria-hidden="true" /> : face}
            <span className="bt-ctl-t">{needs ? t('Needs you') : you ? `You're driving. ${name} is paused.` : driving ? `${name} is driving` : `${name}’s tab`}</span>
            <button type="button" className="bt-btn" disabled={!state?.running || !live} onClick={() => ctl(true)}>{t('Take over')}</button>
            {ask && <button type="button" className="bt-btn" onClick={() => answer('skip')}>{t('Skip')}</button>}
            {(driving || needs) && <Tip label={`Stop ${name}`}><button type="button" className="bt-icon" aria-label={`Stop ${name}`} onClick={stop}><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="2" fill="currentColor" /></svg></button></Tip>}
          </>}
        </div>}
        <button type="button" className={`bt-btn steps${drawer ? ' on' : ''}`} aria-expanded={drawer} onClick={() => setSteps((v) => !v)}>{t('Steps')}{lines.length > 0 && <span className="bt-count">{lines.length}</span>}</button>
        <Tip label={t('About this browser')}><button type="button" className={`bt-icon${info ? ' on' : ''}`} aria-label={t('About this browser')} aria-expanded={info} onClick={() => setInfo((v) => !v)}><Icon name="info" size={16} /></button></Tip>
        {info && <AboutPop name={name} chip={chip} anchor={bar.current} desktop={!!state?.desktop} onClose={() => setInfo(false)} actions={drafting ? { takeOver: () => ctl(true), stop, canTake: !!state?.running && live } : undefined} />}
      </div>
      {(held || ask) && <div className="bt-held" role="group" aria-label={held ? t('You\'re driving') : t('Needs you')} data-testid="held-bar">
        {/* Status only: the hand-back controls are in the toolbar (two buttons for one act read as two acts). */}
        <span className="bt-held-t truncate">{ask ? (held ? `${ask.line}, then press I'm done.` : `${ask.line}.`) : working ? `${name} is waiting.` : `${name} is paused.`}</span>
      </div>}
      {appr.pend && <ApprovalBar name={name} pend={appr.pend} body={appr.body} labels={appr.labels} step={(state?.steps.find((s) => s.state === 'current') ?? state?.steps.at(-1))?.text} site={addrP.host || undefined} />}
      <div className="bt-body">
        <div className="bt-main">
          <div ref={stage} className={`bt-stage${held ? ' held' : ''}`} tabIndex={held ? 0 : -1} onKeyDown={key} onKeyUp={key}
            aria-label={held ? t('Page: you are driving') : t('Page')}
            onPaste={(e) => { if (!held) return; const t = e.clipboardData.getData('text/plain'); if (t) { e.preventDefault(); send({ t: 'text', text: t }) } }}>
            {!state?.desktop && state?.running && frame
              ? <img ref={img} alt={`${name}'s browser`} className="bt-frame" draggable={false} src={`data:image/jpeg;base64,${frame.data}`} onMouseMove={mouse('move')} onMouseDown={mouse('down')} onMouseUp={mouse('up')} onContextMenu={(e) => { if (held) e.preventDefault() }} />
              : pageKey ? null : <div className="bt-empty inner">
                {!live || !state ? <p>{t('Connecting…')}</p> : state.desktop ? <p>{t('{name} has not opened a page yet. Its pages show here as tabs.', { name })}</p> : state.running ? <p>{t('Waiting for the page…')}</p> : <>
                  <strong>{t('{name}’s browser is not open', { name })}</strong>
                  <p>{t('It opens the first time {name} needs a website. You can also open it now and browse alongside.', { name })}</p>
                  <button type="button" className="bt-btn" onClick={() => void post('open')}>{t('Start browser')}</button>
                </>}
              </div>}
          </div>
        </div>
        {drawer && (
          <aside className="bt-drawer" aria-label={t('Steps')}>
            <div className="bt-dhead"><span className="bt-dt truncate">{t('Steps · {name}', { name })}</span><button type="button" className="bt-icon sm" aria-label={t('Close Steps')} onClick={() => setSteps(false)}><Icon name="x" size={12} /></button></div>
            <div className="bt-dbody">
              {lines.length === 0
                ? <p className="bt-muted">{t('No steps yet. They appear as {name} uses the browser.', { name })}</p>
                : <ol className="bt-steps">{lines.map((l) => <li key={l.id} className={`bt-step ${l.state === 'error' ? 'err' : l.state === 'current' ? (working && !held ? 'cur' : 'paused') : 'done'}`}><span className="bt-dot" /><span className="bt-step-t">{l.text}</span>{l.n > 1 && <span className="bt-rep">×{l.n}</span>}</li>)}</ol>}
            </div>
            <div className="bt-dfoot">
              <div className="bt-muted">{t('Repeated steps are folded into one line.')}</div>
              {/* Steers the run from here: the same send the composer makes while a run is going, so the Bot is not stopped. */}
              <form className="bt-tell" onSubmit={(e) => { e.preventDefault(); const t = tell.trim(); if (!t) return; setTell(''); api.sendPrompt(agentId, t).catch((err) => toast(errText(err))) }}>
                <input value={tell} onChange={(e) => setTell(e.target.value)} placeholder={`Tell ${name}…`} aria-label={`Tell ${name}`} />
                <button type="submit" className="bt-icon" aria-label={`Send to ${name}`} disabled={!tell.trim()}><Icon name="send" size={14} /></button>
              </form>
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}
