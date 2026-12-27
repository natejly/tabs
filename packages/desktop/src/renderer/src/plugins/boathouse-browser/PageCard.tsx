import { useEffect, useRef, useState } from 'react'
import type { BrowserAsk } from '@boathouse/protocol'
import { useApp } from '../../context'
import { errText } from '../../api'
import { answerAsk, askFor } from './asks'
import { botStyleOf } from '../../lib/botColor'
import { botWebCtl, useBotWeb, type BotWebEntry } from '../../lib/botWeb'
import { busy, onPage, pendingFor, useBrowserStates } from '../../lib/browserStates'
import { usePendingApprovals } from '../../lib/botApprovals'
import { feedSend, useBrowserFeed } from '../../lib/browserFeed'
import type { BrowserState } from '../../lib/browserTab'
import { CARD_FRAME_MS } from '../../lib/browserPeek'
import { addrParts } from '../../lib/browserTab'
import { presentTense } from '../../lib/browserTabs'
import { actedPage, pageExpanded, pageItemId, pageShown, pageState, pageStateLabel, type PageState } from '../../lib/pageCard'
import { stageDispatch } from '../../lib/stage'
import { Avatar, Button, Tip } from '../../ui'
import './pagecard.css'
import { useViewActive } from '../../components/KeepAlive'
import { t } from '../../../../shared/i18n'

const frames = new Map<string, string>() // the last still per page, so a card that remounts (switching chats) or folds keeps its picture
const THUMB_PX = 480 // bitmap width: the card shows it at most 240 CSS px wide, so 2x

/** A page still, shrunk to a small JPEG. */
async function shrink(dataUrl: string): Promise<string> {
  const img = new Image()
  img.src = dataUrl
  await img.decode()
  const w = Math.min(THUMB_PX, img.naturalWidth), h = Math.round((img.naturalHeight * w) / img.naturalWidth)
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  c.getContext('2d')!.drawImage(img, 0, 0, w, h)
  return c.toDataURL('image/jpeg', 0.6)
}

/** The page's own webview (the Bot's session, `persist:bot-<id>`) captured at most once a second while `on`. Nothing leaves the renderer. */
function useThumb(key: string, on: boolean): string | undefined {
  const [src, setSrc] = useState(frames.get(key))
  const viewActive = useViewActive()
  useEffect(() => {
    if (!on) return
    let dead = false, busy = false
    const tick = async () => {
      if (busy || document.hidden) return
      busy = true
      try {
        const raw = await botWebCtl(key)?.capture()
        const s = raw ? await shrink(raw) : undefined
        if (s && !dead) { frames.set(key, s); setSrc(s) }
      } catch { /* the webview is not attached yet, or the page is closing: next tick */ } finally { busy = false }
    }
    void tick()
    const t = viewActive ? setInterval(() => void tick(), CARD_FRAME_MS) : undefined
    return () => { dead = true; clearInterval(t) }
  }, [key, on, viewActive])
  return src
}

/** True while the element is on screen (a scrolled-away card takes no captures). */
function useOnScreen(): [React.RefObject<HTMLElement>, boolean] {
  const ref = useRef<HTMLElement>(null)
  const [on, setOn] = useState(true)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setOn(!!e?.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, on]
}

/** Shows the page in the panel, this page in front (its tab). Focusing shows the panel (split) if it was hidden. */
function openPage(_ownerId: string, e: BotWebEntry): void {
  stageDispatch({ t: 'focus', id: pageItemId(e) })
}

/**
 * One live card per Bot page, in the chat: the page's still, its title and site, the Bot's face and a state line (Driving, Your turn, Needs you, Done), with Open and Take over.
 * It follows the page in place as the Bot navigates (the title and thumbnail change, no new card), and folds to one line when Done. Page text is page data: text only.
 * An Idle page renders nothing (no card, no wrapper); this stays mounted, so the card is back the moment the page is active again.
 */
function PageCard({ e, ownerId }: { e: BotWebEntry; ownerId: string }) {
  const { agents } = useApp()
  const bot = agents.find((a) => a.id === e.agentId)
  const { entries, acts } = useBotWeb()
  const { done } = useBrowserStates()
  const { state, live } = useBrowserFeed(e.agentId, true)
  const pending = usePendingApprovals()
  const ran = useRef(false) // it was working until it stopped to ask
  useEffect(() => { if (bot?.status !== 'waiting') ran.current = busy(bot?.status) }, [bot?.status])
  const acted = actedPage(entries, e.agentId, state?.tabId, acts) === e.key
  const tab = e.wc !== undefined ? `t${e.wc}` : undefined // control is per tab
  const ask = live ? askFor(state, tab) : undefined
  const st = pageState({ asked: !!ask, held: tab ? !!state?.heldTabs?.includes(tab) || (!!state?.held && state.tabId === tab) : !!state?.held && acted, needs: !!pendingFor(pending, e.agentId), working: onPage(bot?.status, ran.current, pending, e.agentId), done: !!done[pageItemId(e)], acted })
  return pageShown(st) ? <PageCardView e={e} ownerId={ownerId} st={st} state={state} live={live} acted={acted} tab={tab} ask={ask} /> : null
}

/** The card itself: its own component so the on-screen observer and the thumbnail capture start when the card appears. */
function PageCardView({ e, ownerId, st, state, live, acted, tab, ask }: { e: BotWebEntry; ownerId: string; st: PageState; state: BrowserState | undefined; live: boolean; acted: boolean; tab: string | undefined; ask: BrowserAsk | undefined }) {
  const { agents, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const bot = agents.find((a) => a.id === e.agentId)
  const name = bot?.name ?? 'The Bot'
  const { pages } = useBotWeb()
  const open = pageExpanded(st)
  const [ref, visible] = useOnScreen()
  const thumb = useThumb(e.key, open && visible)
  const url = pages[e.key]?.url || e.url
  const host = addrParts(url).host
  const title = pages[e.key]?.title || host || 'New page'
  const step = acted ? state?.steps.find((s) => s.state === 'current') : undefined
  const line = ask ? (st === 'yours' ? `${ask.line}, then press I'm done.` : `${ask.line}.`) : st === 'driving' ? (step ? presentTense(step.text) : `${name} is working on this page`) : st === 'yours' ? (acted ? `${name} waits until you give it back.` : `${name} leaves this page alone until you give it back.`) : st === 'needs' ? `${name} is waiting for you to approve a step.` : ''
  const front = () => openPage(ownerId, e)
  const take = () => { front(); feedSend(e.agentId, { t: 'control', on: true, ...(tab ? { tab } : {}) }) }
  const give = () => feedSend(e.agentId, { t: 'control', on: false, ...(tab ? { tab } : {}) })
  const answer = (action: 'done' | 'skip' | 'login') => { setBusy(true); answerAsk(e.agentId, ask!.id, action).catch((err) => toast(errText(err))).finally(() => setBusy(false)) }
  const face = bot ? <Avatar agent={bot} size={20} /> : null
  const [label, labelEnd] = pageStateLabel(st, name)
  const loginLabel = ask?.login ? t('Use my {site} login', { site: ask.login }) : ''
  return (
    <section ref={ref} data-ask={ask?.id} className="pc bot-item bot-scope" style={botStyleOf(bot)} data-testid="page-card" data-state={st} data-page={e.key} aria-label={`${name}’s page`}>
      {/* One waiting card, not two: while this one asks, the same ask's notice card is put away (it stays for a phone, a cloud browser or a closed page). */}
      {ask && <style>{`.entry-widget:has(.wg.active[data-card-id="boathouse-browser-handoff:${e.agentId}"]){display:none}`}</style>}
      <header className="pc-head">
        {face}
        <Tip label={title} whenCut><span className="pc-title truncate">{title}</span></Tip>
        {host && <Tip label={host} whenCut><span className="pc-site truncate">{host}</span></Tip>}
        <Tip label={label} whenCut><span className="pc-state" role="status"><i className="pc-dot" aria-hidden="true" /><span className="pc-state-words"><span className="truncate">{label}</span>{labelEnd && <span className="truncate pc-state-end">{labelEnd}</span>}</span></span></Tip>
        {!open && <Button size="sm" onClick={front}>{t('Open')}</Button>}
      </header>
      {open && (
        <div className="pc-body">
          <div className="pc-thumb" aria-hidden={!thumb}>{thumb ? <img alt={`${title}, live`} src={thumb} draggable={false} /> : <span>{t('Loading')}</span>}</div>
          <div className="pc-side">
            <div className="pc-line">{line}</div>
            {ask?.login && <div className="pc-hint">{t('Using your login shares only that site’s cookies, never your password.')}</div>}
            {!ask && <div className="pc-actions">
              <Button variant="primary" onClick={front}>{t('Open')}</Button>
              {st === 'yours' ? <Button onClick={give}>{t('Give back')}</Button> : <Button disabled={!state?.running || !live} onClick={take}>{t('Take over')}</Button>}
            </div>}
          </div>
          {/* A waiting request has up to three buttons: their own row, the width of the card, so they do not stack up beside the picture. */}
          {ask && <div className="pc-actions pc-asks">
            {st === 'yours' ? <Button variant="primary" disabled={busy} onClick={() => answer('done')}>{t('I\'m done')}</Button> : <Button variant="primary" disabled={!state?.running} onClick={take}>{t('Take over')}</Button>}
            {ask.login && <Tip label={loginLabel} whenCut><Button disabled={busy} onClick={() => answer('login')}>{loginLabel}</Button></Tip>}
            <Button disabled={busy} onClick={() => answer('skip')}>{t('Skip')}</Button>
          </div>}
        </div>
      )}
    </section>
  )
}

/** The cards for these Bots' pages (a Bot's chat: itself; a crew's: its members). `ownerId` is the chat's own id, where the panel opens. */
export function BotPageCards({ botIds, ownerId }: { botIds: readonly string[]; ownerId: string }) {
  const { entries } = useBotWeb()
  // No wrapper: each card is its own item of the transcript column, so a chat whose pages are all Idle leaves nothing (and no gap) behind.
  return <>{entries.filter((e) => botIds.includes(e.agentId)).map((e) => <PageCard key={e.key} e={e} ownerId={ownerId} />)}</>
}
