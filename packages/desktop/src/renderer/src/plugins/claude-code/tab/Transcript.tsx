import { engineLabel, type CodeEvent, type CodeSession } from '@boathouse/protocol'
import { nextFollow, touchUp, wheelUp } from '../../../lib/followScroll'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../../ui'
import { JumpToLatest, useJumpToLatest } from '../../../components/JumpToLatest'
import { useApp } from '../../../context'
import { capped, isEngineNote, visible } from './clean'
import { agentCount, buildRows, foregroundWait, needsYou, type Row } from './model'
import { buildTimeline, withoutWork, type Item } from './timeline'
import { AgentCard, AgentGroup, ApprovalRow, FoldRow, GroupRow, LiveRow, WorkRow } from './WorkRows'
import { RowSession } from './ToolThumbs'
import { PartialRow } from './CcParts'
import { StreamDots } from '../../../components/TypingIndicator'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { Icon } from '../../../components/icons'
import { collectImages, Lightbox, type LbItem } from './Lightbox'
import { SentFile } from './ComposerExtras'
import { MediaRow } from './MediaRow'
import { PlainMarkdown } from './PlainMarkdown'
import { PlanCard } from './PlanCard'
import { codeApi } from '../api'
import { tabApi } from './api'
import { RewindDialog } from './RewindDialog'
import { keepScroll, keptScroll } from './viewKeep'
import { pointFor, rewoundRanges, runsOf, type Point } from './rewind'

const WINDOW = 300

type RowsProps = { onQueued?(seq: number, action: 'edit' | 'remove'): void; /** Foreground agents a queued message waits behind. */ wait?: number; items: Item[]; session: CodeSession; sessionId?: string; botName?(id: string): string; onPlanDone(): void; live: boolean; /** The approval card is on screen right under the transcript, so its summary row would only repeat it. */ cardBelow?: boolean; /** Rewind points and the click, only while the session is settled; `none` says why there are no points at all. */ rw?: { points: Point[]; onRewind(turn: number): void; onFork?(turn: number): void; none?: string; lastSeq?: number } }
/** What closes a turn: a quiet note only when it did not finish normally, and a hover-only Rewind icon. Nothing at all when neither applies. */
function TurnEnd({ row, rw }: { row: Extract<Row, { kind: 'turn' }>; rw: RowsProps['rw'] }) {
  const pt = rw && pointFor(row.seq, rw.points)
  const none = !pt && rw?.none && row.seq === rw.lastSeq ? rw.none : undefined
  if (!row.text && !pt && !none) return null
  return <div className={`ct-turnend${row.failed ? ' failed' : ''}`}>{row.text && <span className="ct-turnend-note">{row.text}</span>}
    {pt && rw!.onFork && <Button variant="ghost" size="sm" icon="branch" className="ct-rewind" data-testid="fork-from-here" aria-label="Fork from here" title="Fork from here" onClick={() => rw!.onFork!(pt.turn)} />}
    {pt ? <Button variant="ghost" size="sm" icon="undo" className="ct-rewind" data-testid="rewind-to-here" aria-label="Rewind files to here" title="Rewind files to here" onClick={() => rw!.onRewind(pt.turn)} />
      : none ? <Button variant="ghost" size="sm" icon="undo" className="ct-rewind" data-testid="rewind-none" aria-label="No rewind here" title={none} disabled /> : null}</div>
}
/** A long message the owner (or a Bot) sent: the first part, and Show more for the rest. Never cut without a way to read it all. */
export function Clipped({ text, max = 4000 }: { text: string; max?: number }) {
  const [all, setAll] = useState(false)
  if (all || text.length <= max) return <>{visible(text)}</>
  return <>{visible(text.slice(0, max))}{'\u2026 '}<Button size="sm" variant="ghost" className="ct-showmore" data-testid="ct-showmore" onClick={() => setAll(true)}>Show more</Button></>
}
/** A held message the session ended before it could deliver: one click sends it again (a closed session wakes with it). */
function SendAgain({ sessionId, text }: { sessionId: string; text: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  if (state === 'sent') return <>Sent again</>
  return <>Not delivered · <Button size="sm" variant="ghost" className="ct-resend" data-testid="ct-resend" disabled={state === 'sending'} onClick={() => { setState('sending'); tabApi.send(sessionId, text, false).then(() => setState('sent'), () => setState('idle')) }}>Send again</Button></>
}
/** Items to markup: messages as before, work as T3-style lines, groups, the live row, folds and subagent cards. */
function Rows(p: RowsProps) {
  const { session, sessionId, botName, onPlanDone, onQueued } = p
  const { settings, devMode } = useApp()
  const showTools = settings.showToolCalls !== false
  return <>{p.items.map((it) => {
    switch (it.kind) {
      case 'work': return it.w.tone === 'agent' ? <AgentCard key={it.seq} w={it.w} live={p.live} engine={session.engine} children={(kids) => <Rows {...p} items={kids} />} /> : <WorkRow key={it.seq} w={it.w} />
      case 'agents': return <AgentGroup key={it.seq} g={it} live={p.live} engine={session.engine} children={(kids) => <Rows {...p} items={kids} />} />
      case 'group': return <GroupRow key={it.seq} label={it.label} works={it.works} failed={it.failed} tone={it.tone} />
      case 'live': return <LiveRow key={it.seq} latest={it.latest} works={it.works} thought={it.thought} still={!showTools} />
      case 'fold': return <FoldRow key={it.seq} label={it.label}><Rows {...p} items={it.items} /></FoldRow>
      case 'approval': return p.cardBelow ? null : <ApprovalRow key="approval" a={it.a} />
      case 'row': {
        const b = it.row
        return b.kind === 'text' ? <div key={b.seq} className="ct-text"><PlainMarkdown text={visible(capped(b.text))} /></div>
          : b.kind === 'owner' ? <div key={b.seq} className="ct-owner">{sessionId && b.attachments?.length ? <div className="ct-sent">{b.attachments.map((a) => <SentFile key={a.id} sessionId={sessionId} a={a} />)}</div> : null}<div className={`ct-bubble${b.queued ? ' queued' : ''}${b.cmd ? ' cmd' : ''}`} {...(b.cmd ? { 'data-command': '' } : {})} {...(b.queued ? { title: 'Waiting to send', 'aria-label': 'Waiting to send' } : {})}><Clipped text={b.text} /></div><span className="ct-owner-meta">{b.queued ? (onQueued ? <span className="ct-queued-actions" role="group" aria-label="Waiting to send">{p.wait ? <span className="ct-queued-why">Waiting on {agentCount(p.wait)}</span> : null}<button type="button" className="ct-queued-act" aria-label="Edit queued message" onClick={() => onQueued(b.seq, 'edit')}>Edit</button><button type="button" className="ct-queued-act" aria-label="Remove queued message" onClick={() => onQueued(b.seq, 'remove')}>Remove</button></span> : '') : b.undelivered ? (sessionId ? <SendAgain sessionId={sessionId} text={b.text} /> : 'Not delivered') : ''}</span></div>
          : b.kind === 'typed' ? <p key={b.seq} className="ct-typed"><span className="ct-typed-meta">Typed in terminal</span> <Clipped text={b.text} /></p>
          : b.kind === 'imported' ? <div key={b.seq} className="ct-owner ct-imported"><div className="ct-bubble"><Clipped text={b.text} /></div><span className="ct-owner-meta">You, in {engineLabel(session)}, earlier</span></div>
          : b.kind === 'bot' ? <div key={b.seq} className="ct-botsent"><p><strong>{b.name ?? (b.botId && botName ? botName(b.botId) : 'A Bot')} sent</strong> <Clipped text={b.text} /></p>{sessionId && b.attachments?.length ? <div className="ct-sent">{b.attachments.map((a) => <SentFile key={a.id} sessionId={sessionId} a={a} />)}</div> : null}</div>
          : b.kind === 'plan' ? (!devMode && (b.status === 'accepted' || b.status === 'rejected' || b.status === 'answered') ? null /* answered: the card leaves, like a chat card (lib/visibility isSettledCard) */ : <PlanCard key={b.seq} s={session} row={b} text={b.text} onDone={onPlanDone} />)
          : b.kind === 'turn' ? <TurnEnd key={b.seq} row={b} rw={p.rw} />
          : b.kind === 'task' ? (b.detail ? <details key={b.seq} className="ct-line task"><summary>{visible(b.text)}</summary><pre className="ct-task-detail">{visible(capped(b.detail, 4000))}</pre></details> : <p key={b.seq} className="ct-line task">{visible(b.text)}</p>)
          : b.kind === 'media' ? (sessionId ? <MediaRow key={b.seq} sessionId={sessionId} items={b.items} caption={b.caption} /> : null)
          : b.kind === 'note' ? <p key={b.seq} className={`ct-line ${b.kind}`}>{visible(b.text)}</p>
          : null
      }
    }
  })}</>
}

/** The session's transcript in a centred lane: assistant text on the page, owner messages as right-aligned bubbles, flat tool rows, a quiet note after a stopped or failed turn. Only the latest rows are drawn; "Show earlier" adds more. */
export function Transcript({ onQueued, events, botName, session, waitingPlan, onPlanDone, onFork, sessionId, partial, sendNow }: { /** Edit or Remove under a waiting message (by its log position). */ onQueued?(seq: number, action: 'edit' | 'remove'): void; /** Held messages while a turn runs: a Send now button under them delivers them as a steer. */ sendNow?: { busy: boolean; run(): void }; events: CodeEvent[]; botName?(id: string): string; session: CodeSession; /** The ExitPlanMode call the session waits on ('*' when its id is unknown: the latest plan row). */ waitingPlan?: string; onPlanDone(): void; /** "Fork from here" on a finished turn; absent = no button. */ onFork?(turn: number): void; /** For the thumbnails of files sent with a message. */ sessionId?: string; /** The turn's text streaming in. */ partial?: string | null }) {
  const { devMode, settings } = useApp()
  const showTools = settings.showToolCalls !== false
  const shown = useMemo(() => (devMode ? events : events.filter((e) => !isEngineNote(e))), [events, devMode]) // engine plumbing notes are Dev mode only
  const rows = useMemo(() => buildRows(shown, { engine: session.engine }), [shown, session.engine])
  const [limit, setLimit] = useState(WINDOW)
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const lane = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const lastTop = useRef(0)
  const pinned = useRef(0) // when we last moved the box ourselves
  const touchY = useRef(0)
  const jumper = useJumpToLatest(box, () => { stick.current = true })
  useLayoutEffect(() => { // shown again: where it was left (the foot when following), in place before the first paint; never animated
    const el = box.current, k = sessionId ? keptScroll(sessionId) : undefined
    if (!el || !k) return
    stick.current = k.follow; pinned.current = performance.now()
    el.scrollTop = k.follow ? el.scrollHeight : k.top
    lastTop.current = el.scrollTop // the clamped value, or the first scroll event would read as the reader moving up
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, on mount
  useLayoutEffect(() => { if (stick.current) { pinned.current = performance.now(); end.current?.scrollIntoView?.({ block: 'end' }) } }, [rows.length]) // before paint: the window dropping old rows above moves the box (scroll anchoring); pinned at once, that is not the reader
  useEffect(() => { // the running-status row under the transcript shrinks the box, and a live row or a streamed result grows the lane without a new row: keep the foot in view while following
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { if (stick.current) { pinned.current = performance.now(); el.scrollTop = el.scrollHeight } })
    ro.observe(el)
    if (lane.current) ro.observe(lane.current)
    return () => ro.disconnect()
  }, [])
  // A plan the session waits on is the ask at the foot of the tab, not a row here; a pending approval is a row at the foot of the work (its buttons are the card under the transcript).
  const w = session.waiting
  const live = session.live && session.state === 'running'
  const approval = w?.kind === 'approval' && !waitingPlan && w.toolName !== 'ExitPlanMode' ? { title: w.title.split('\n')[0]!, ...((w.command ?? w.detail) ? { command: w.command ?? w.detail } : {}) } : undefined
  const built = useMemo(() => buildTimeline(shown, { engine: session.engine, live, open: session.live, waitingPlan, ...(approval ? { approval } : {}) }), [shown, session.engine, live, session.live, waitingPlan, approval?.title, approval?.command]) // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => (showTools ? built : withoutWork(built)), [built, showTools])
  const list = all.slice(-limit)
  const ranges = useMemo(() => rewoundRanges(events), [events])
  const settledNow = session.state !== 'running' && session.state !== 'waiting' && session.state !== 'queued' // a live session between turns can be rewound too (the server closes its process first)
  const fg = foregroundWait(shown, { queued: rows.some((r) => r.kind === 'owner' && r.queued && !r.undelivered), live, open: session.live }) // foreground agents hold a queued message until they return
  const turnRows = rows.filter((r) => r.kind === 'turn').length
  const [points, setPoints] = useState<Point[]>([])
  const [none, setNone] = useState<string | undefined>()
  const [lb, setLb] = useState<{ items: LbItem[]; index: number; opener: HTMLElement } | null>(null)
  const [rewindTurn, setRewindTurn] = useState<number | null>(null)
  useEffect(() => { // the point is recorded just after the turn settles: ask again shortly
    if (!sessionId || !settledNow) { setPoints([]); setNone(undefined); return }
    let on = true
    const load = () => codeApi.rewindPoints(sessionId).then((r) => { if (on) { setPoints(r.points); setNone(r.none) } }, () => { if (on) { setPoints([]); setNone(undefined) } })
    void load()
    const t = setTimeout(() => void load(), 1500)
    return () => { on = false; clearTimeout(t) }
  }, [sessionId, settledNow, turnRows, ranges.length])
  const rw = settledNow && (points.length || none) ? { points: points.filter((p) => !ranges.some(([a, b]) => p.seq > a && p.seq < b)), onRewind: setRewindTurn, onFork, ...(none ? { none } : {}), lastSeq: rows.filter((r) => r.kind === 'turn').pop()?.seq } : undefined
  return (
    <div className="ct-scroll-wrap">
    <div className="ct-scroll" data-own-scroll ref={box} onWheel={(e) => { if (wheelUp(e, box.current!)) stick.current = false }} onTouchStart={(e) => { touchY.current = e.touches[0]?.clientY ?? 0 }} onTouchMove={(e) => { if (touchUp(touchY.current, e.touches[0]?.clientY ?? 0, e.target, box.current!)) stick.current = false }} onScroll={() => { const b = box.current!; const d = b.scrollHeight - b.scrollTop - b.clientHeight; /* our own pin can land a few px short while the lane settles: not the reader */ stick.current = stick.current && performance.now() - pinned.current < 200 && d < 40 ? true : nextFollow({ following: stick.current, prevTop: lastTop.current, top: b.scrollTop, distance: d, slack: 40 }); lastTop.current = b.scrollTop; if (sessionId) keepScroll(sessionId, b.scrollTop, stick.current) }}>
      <RowSession.Provider value={sessionId}>
      <div className="ct-lane" ref={lane} onClick={(e) => { const c = lane.current && collectImages(lane.current, e.target); if (c) setLb(c) }} onClickCapture={(e) => { if ((e.target as HTMLElement).closest('[aria-expanded]')) stick.current = false }}>
        {rows.length === 0 && <p className="hint ct-empty">Nothing yet. It starts writing here.</p>}
        {all.length > list.length && <div><Button size="sm" variant="ghost" onClick={() => { stick.current = false; setLimit((n) => n + WINDOW) }}>Show {Math.min(WINDOW, all.length - list.length)} earlier ({(all.length - list.length).toLocaleString('en-US')} not shown)</Button></div>}
        {runsOf(list, ranges).map((run, i) => run.rewound
          ? <div key={`rw${i}`} className="ct-rewound" data-testid="rewound-run"><p className="ct-rewound-label">Rewound</p><Rows items={run.items} session={session} sessionId={sessionId} botName={botName} onPlanDone={onPlanDone} live={false} /></div>
          : <Rows key={`ok${i}`} onQueued={onQueued} wait={fg} items={run.items} session={session} sessionId={sessionId} botName={botName} onPlanDone={onPlanDone} live={live} rw={rw} cardBelow={needsYou(session) && !!approval && !!w?.approvalId} />)}
        {partial ? <PartialRow text={partial} /> : null}
        {(live || session.state === 'queued') && <StreamDots label="Working" lead={<ProviderLogo model={session.model} engine={session.engine ?? 'claude-code'} size={20} fallback={<Icon name="terminal" size={20} />} />} />}{/* the server's turn state: gone when the turn ends or an ask waits on the owner */}
        {sendNow && <div className="ct-owner ct-queue-row" data-testid="ct-queue"><Button size="sm" className="ct-queue-now" data-testid="ct-send-now" tip={fg ? 'Send it now: it stops the agents running and interrupts the step' : 'Send it now: it interrupts the step that is running'} aria-label={fg ? `Send now (stops ${agentCount(fg)})` : undefined} disabled={sendNow.busy} onClick={sendNow.run}>{fg ? `Send now (stops ${agentCount(fg)})` : 'Send now'}</Button></div>}
        {lb && sessionId && <Lightbox sessionId={sessionId} items={lb.items} index={lb.index} opener={lb.opener} onIndex={(i) => setLb({ ...lb, index: i })} onClose={() => setLb(null)} />}
        {rewindTurn !== null && sessionId && <RewindDialog id={sessionId} turn={rewindTurn} onClose={() => setRewindTurn(null)} onDone={() => { setRewindTurn(null); onPlanDone() }} />}
        <div ref={end} />
      </div>
      </RowSession.Provider>
    </div>
    {jumper.away && <JumpToLatest onClick={jumper.jump} />}
    </div>
  )
}
