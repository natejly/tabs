import { showToast } from '../../../lib/toast'
import { toolCalls } from '../../../lib/visibility'
import { promptLink } from '../../../lib/osLink'
import { engineLabel, type CodeEvent, type CodeLineageItem, type CodeSession } from '@boathouse/protocol'
import { nextFollow, touchUp, wheelUp } from '../../../lib/followScroll'
import { reveal } from '../../../lib/threadFind'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../../ui'
import { JumpToLatest, useJumpToLatest } from '../../../components/JumpToLatest'
import { useApp } from '../../../context'
import { capped, isEngineNote, visible } from './clean'
import { agentCount, buildRows, foregroundWait, needsYou, reportedModels, type Row } from './model'
import { withHelperRows } from './helperRows'
import { detailsApi } from './viewApi'
import { sideStart } from './sideStart'
import { SideBriefCtx, SideBriefLine } from './SideBriefLine'
import { buildTimeline, foldNotes, withoutWork, zenItems, type Item, type Work } from './timeline'
import { DiffOpen, type DiffNav } from './diffNav'
import { openSubagentTab } from './subagentRef'
import { appBase, openAppTab } from './appTab'
import { AgentCard, AgentGroup, ApprovalRow, ChangesCard, relPath, FoldRow, GroupRow, LiveRow, WorkRow } from './WorkRows'
import { freshSeqs } from './fresh'
import { Resized } from './resizedCtx'
import { RowSession } from './ToolThumbs'
import { PartialRow } from './CcParts'
import { collectImages, Lightbox, type LbItem } from './Lightbox'
import { SentFile } from './ComposerExtras'
import { ReviewSelection } from './ReviewSelection'
import { ReplyButton } from './ReviewChips'
import { clock } from '../../../lib/timeFormat'
import { msgTime } from '../../../lib/msgTime'
import { useReadAloud } from '../../../lib/readAloud'
import { MediaRow } from './MediaRow'
import { openPageTab } from './pageTab'
import { McpAppCard } from '../../mcp/McpAppCard'
import { PlainMarkdown } from './PlainMarkdown'
import { PlanCard } from './PlanCard'
import { QuestionRow } from './QuestionRow'
import { BotPrompt } from './BotPrompt'
import { Clipped } from './Clipped'
import { WorkflowBlock } from './WorkflowBlock'
import { codeApi } from '../api'
import { tabApi } from './api'
import { RewindDialog } from './RewindDialog'
import { openSession } from './Handoff'
import { limitUntil } from '../status'
import { emit, on } from '../../../lib/bus'
import { TurnRail } from './TurnRail'
import { activeMark, turnMarks } from './turnMarks'
import { keepScroll, keptScroll } from './viewKeep'
import { rowInView, seekRow } from './scrollAnchor'
import { CodingFind } from './CodingFind'
import { FindTarget } from './FindTarget'
import { holder } from './findRows'
import { pointBefore, pointFor, rewoundRanges, runsOf, type Point } from './rewind'
import { t, localeTag } from '../../../../../shared/i18n'

const WINDOW = 300
export { Clipped }

type RowsProps = { /** Rows inside a fold or a subagent: none of them closes a turn. */ inner?: boolean; /** Items that arrived live: they rise in (fresh.ts). */ fresh?: ReadonlySet<number>; /** Opens the session's Diff view (the Changes card's Open diff), or on a commit, turn or file. */ onDiff?(nav?: DiffNav): void; /** Full model ids this session has seen (subagents' reported ones): pins a subagent's alias to a version. */ known?: string[]; onQueued?(seq: number, action: 'edit' | 'remove'): void; /** Foreground agents a queued message waits behind. */ wait?: number; items: Item[]; session: CodeSession; sessionId?: string; botName?(id: string): string; onPlanDone(): void; live: boolean; /** The approval card is on screen right under the transcript, so its summary row would only repeat it. */ cardBelow?: boolean; /** Rewind points and the click, only while the session is settled; `none` says why there are no points at all. */ rw?: { points: Point[]; onRewind(turn: number): void; onFork?(turn: number): void; /** "Edit from here": rewind to before an owner message and put its words back in the composer. */ onEdit?(turn: number, text: string): void; none?: string; lastSeq?: number } }
/** What closes a turn: a quiet note only when it did not finish normally, and a hover-only Rewind icon. Nothing at all when neither applies. */
function TurnEnd({ row, rw, sessionId }: { row: Extract<Row, { kind: 'turn' }>; rw: RowsProps['rw']; sessionId?: string }) {
  const pt = rw && pointFor(row.seq, rw.points.filter((p) => p.files !== false)) // a point with no file checkpoints has no files to rewind
  const none = !pt && rw?.none && row.seq === rw.lastSeq ? rw.none : undefined
  if (!row.text && !pt && !none) return null
  return <div className={`ct-turnend${row.failed ? ' failed' : ''}`}>{row.text && <span className="ct-turnend-note">{row.retry && sessionId ? t('Run interrupted') : row.text}</span>}
    {row.retry && sessionId && <Button variant="ghost" size="sm" className="ct-retry" data-testid="ct-retry" onClick={() => { void tabApi.send(sessionId, row.retry!, false) }}>{t('Retry')}</Button>}
    {pt && rw!.onFork && <Button variant="ghost" size="sm" icon="branch" className="ct-rewind" data-testid="fork-from-here" aria-label={t('Fork from here')} title={t('Fork from here')} onClick={() => rw!.onFork!(pt.turn)} />}
    {pt ? <Button variant="ghost" size="sm" icon="undo" className="ct-rewind" data-testid="rewind-to-here" aria-label={t('Rewind files to here')} title={t('Rewind files to here')} onClick={() => rw!.onRewind(pt.turn)} />
      : none ? <Button variant="ghost" size="sm" icon="undo" className="ct-rewind" data-testid="rewind-none" aria-label={t('No rewind here')} title={none} disabled /> : null}</div>
}
/** Assistant text past the display cap: the first part as markdown, and Show all for the rest (never cut with no way to read it). */
function LongText({ text, max = 20_000, onCommit }: { text: string; max?: number; onCommit?(sha: string): void }) {
  const [all, setAll] = useState(false)
  if (all || text.length <= max) return <PlainMarkdown text={visible(text)} onCommit={onCommit} />
  return <><PlainMarkdown text={visible(text.slice(0, max))} onCommit={onCommit} /><Button size="sm" variant="ghost" className="ct-showmore" data-testid="ct-showmore" onClick={() => setAll(true)}>{t('Show all ({v0} more characters)', { v0: (text.length - max).toLocaleString(localeTag()) })}</Button></>
}
/** Under a reply, on hover: Copy message, Fork from this response, Read aloud, Reply, and when it was said. */
function TextActions({ sid, row, rw, end }: { sid: string; row: Extract<Row, { kind: 'text' }>; rw: RowsProps['rw']; end?: boolean }) {
  const [copied, setCopied] = useState(false)
  const aloud = useReadAloud(`ct-${sid}-${row.seq}`)
  const pt = rw?.onFork ? pointFor(row.seq, rw.points.filter((p) => p.files !== false)) : undefined
  const copy = () => { void navigator.clipboard?.writeText(row.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }
  return (
    <div className="ct-msg-actions" data-end={end ? '' : undefined} role="toolbar" aria-label={t('Message actions')}>
      {row.at ? <time className="hint ct-time" dateTime={new Date(row.at).toISOString()} title={msgTime(row.at)}>{clock(row.at)}</time> : null}
      <Button size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} data-testid="copy-message" aria-label={copied ? t('Copied') : t('Copy message')} tip={copied ? 'Copied' : 'Copy message'} onClick={copy} />
      {pt && <Button size="sm" variant="ghost" icon="branch" data-testid="fork-from-response" aria-label={t('Fork from this response')} tip="Fork from this response" onClick={() => rw!.onFork!(pt.turn)} />}
      {aloud.supported && <Button size="sm" variant="ghost" icon={aloud.on ? 'stop' : 'speaker'} aria-label={aloud.on ? t('Stop reading') : t('Read aloud')} aria-pressed={aloud.on} tip={aloud.on ? 'Stop reading' : 'Read aloud'} onClick={(e) => aloud.toggle(row.text, e.currentTarget)} />}
      <ReplyButton sid={sid} seq={row.seq} text={row.text} />
    </div>
  )
}
/** Under the owner's own message: Copy prompt, and when it was sent. */
function CopyPrompt({ text, at, session }: { text: string; at?: number; session: CodeSession }) {
  const [copied, setCopied] = useState(false)
  const [linked, setLinked] = useState(false)
  return (
    <span className="ct-copyprompt">
      {at ? <time className="hint ct-time" title={msgTime(at)}>{clock(at)}</time> : null}
      <Button size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} data-testid="copy-prompt" aria-label={copied ? t('Copied') : t('Copy prompt')} tip={copied ? 'Copied' : 'Copy prompt'} onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }} />
      <Button size="sm" variant="ghost" icon={linked ? 'check' : 'share'} data-testid="copy-prompt-link" aria-label={linked ? t('Copied') : t('Copy prompt link')} tip={linked ? t('Copied') : t('Copy prompt link')} onClick={() => { void navigator.clipboard?.writeText(promptLink(text, session.agentId, { repo: session.scratch ? undefined : session.repoId, model: session.model })).then(() => { setLinked(true); setTimeout(() => setLinked(false), 1500); if (text.length > 8000) showToast(t('Link copied. The prompt was cut to 8,000 characters')) }).catch(() => {}) }} />
    </span>
  )
}
/** A held message the session ended before it could deliver: one click sends it again (a closed session wakes with it). */
function SendAgain({ sessionId, text }: { sessionId: string; text: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  if (state === 'sent') return <>{t('Sent again')}</>
  return <>{t('Not delivered')} · <Button size="sm" variant="ghost" className="ct-resend" data-testid="ct-resend" disabled={state === 'sending'} onClick={() => { setState('sending'); tabApi.send(sessionId, text, false).then(() => setState('sent'), () => setState('idle')) }}>{t('Send again')}</Button></>
}
const NO_ENDS: ReadonlySet<number> = new Set()
/** The last reply of each finished turn: its actions and time stay on screen, the others' show on hover. */
export function turnEnds(items: readonly Item[], live: boolean): ReadonlySet<number> {
  const out = new Set<number>()
  let last: number | undefined
  for (const it of items) {
    if (it.kind !== 'row') continue
    if (it.row.kind === 'text') last = it.row.seq
    else if (it.row.kind === 'owner' && !it.row.queued) { if (last !== undefined) out.add(last); last = undefined }
  }
  if (last !== undefined && !live) out.add(last)
  return out
}
/** Items to markup: messages as before, work as lines, groups, the live row, folds and subagent cards. */
export function Rows(p: RowsProps) {
  const { session, sessionId, botName, onPlanDone, onQueued } = p
  const { settings, devMode } = useApp()
  const showTools = toolCalls(settings, 'code') !== 'hidden'
  const open = sessionId ? (w: Work) => openSubagentTab(session, w) : undefined // a subagent opens as its own tab (Settings > Chat decides which click)
  const target = useContext(FindTarget)
  const ends = p.inner ? NO_ENDS : turnEnds(p.items, !!p.live)
  return <>{p.items.map((it) => {
    const el = row(it)
    return el && p.fresh?.has(it.seq) ? <div key={`in${it.seq}`} className="tl-in">{el}</div> : el
  })}</>
  function row(it: Item): ReactNode {
    switch (it.kind) {
      case 'work': return it.w.tone === 'agent' ? <AgentCard key={it.seq} w={it.w} live={p.live} engine={session.engine} inherited={session.model} known={p.known} catalog={session.caps?.models} onOpen={open} children={(kids) => <Rows {...p} inner fresh={undefined} items={kids} />} /> : <WorkRow key={it.seq} w={it.w} />
      case 'agents': return <AgentGroup key={it.seq} g={it} onOpen={open} live={p.live} engine={session.engine} inherited={session.model} known={p.known} catalog={session.caps?.models} children={(kids) => <Rows {...p} inner fresh={undefined} items={kids} />} />
      case 'group': return <GroupRow key={it.seq} label={it.label} works={it.works} failed={it.failed} tone={it.tone} add={it.add} del={it.del} />
      case 'live': return <LiveRow key={it.seq} latest={it.latest} works={it.works} thought={it.thought} still={!showTools} paused={!!session.waiting} since={it.since} />
      case 'fold': return <FoldRow key={it.seq} label={it.label} reveal={target !== null && holder(it.items, target) >= 0} calls={showTools ? it.calls : undefined}><Rows {...p} inner fresh={undefined} items={it.items} /></FoldRow>
      case 'changes': return <ChangesCard key={`ch${it.seq}`} c={it.c} seq={it.seq} root={session.cwd} onDiff={p.onDiff ? () => p.onDiff!() : undefined} />
      case 'approval': return p.cardBelow ? null : <ApprovalRow key="approval" a={it.a} />
      case 'row': {
        const b = it.row
        return b.kind === 'text' ? <div key={b.seq} className="ct-text" data-seq={b.seq}><LongText text={b.text} onCommit={p.onDiff ? (sha) => p.onDiff!({ mode: 'commits', sha }) : undefined} />{sessionId && <TextActions sid={sessionId} row={b} rw={p.rw} end={ends.has(b.seq)} />}</div>
          : b.kind === 'owner' ? <div key={b.seq} className="ct-owner" data-seq={b.seq}><SideBriefLine seq={b.seq} />{sessionId && b.attachments?.length ? <div className="ct-sent">{b.attachments.map((a) => <SentFile key={a.id} sessionId={sessionId} a={a} />)}</div> : null}<div className={`ct-bubble${b.queued ? ' queued' : ''}${b.cmd ? ' cmd' : ''}`} {...(b.cmd ? { 'data-command': '' } : {})} {...(b.queued ? { title: t('Waiting to send'), 'aria-label': 'Waiting to send' } : {})}><Clipped text={b.text} /></div><span className="ct-owner-meta">{b.steer && !b.queued && !b.cmd ? <span className="ct-steer-label" data-testid="steer-label">{b.after || b.cut ? t('Steer') : t('Steer · waiting to be read')}</span> : null}{!b.cmd && !b.queued ? <CopyPrompt text={b.text} at={b.at} session={session} /> : null}{b.queued ? (onQueued ? <span className="ct-queued-actions" role="group" aria-label={t('Waiting to send')}>{p.wait ? <span className="ct-queued-why">{t('Waiting on {v0}', { v0: agentCount(p.wait) })}</span> : null}<button type="button" className="ct-queued-act" aria-label={t('Edit queued message')} onClick={() => onQueued(b.seq, 'edit')}>{t('Edit')}</button><button type="button" className="ct-queued-act" aria-label={t('Remove queued message')} onClick={() => onQueued(b.seq, 'remove')}>{t('Remove')}</button></span> : '') : b.undelivered ? (sessionId ? <SendAgain sessionId={sessionId} text={b.text} /> : t('Not delivered')) : (() => { const pt = !b.cmd && p.rw?.onEdit ? pointBefore(b.seq, p.rw.points) : undefined; return pt ? <Button variant="ghost" size="sm" icon="undo" className="ct-rewind" data-testid="edit-from-here" aria-label={t('Edit from here')} title={t('Edit from here: rewind to before this message and edit it')} onClick={() => p.rw!.onEdit!(pt.turn, b.text)} /> : '' })()}</span></div>
          : b.kind === 'typed' ? <p key={b.seq} className="ct-typed" data-seq={b.seq}><span className="ct-typed-meta">{t('Typed in terminal')}</span> <Clipped text={b.text} /></p>
          : b.kind === 'imported' ? <div key={b.seq} className="ct-owner ct-imported" data-seq={b.seq}><div className="ct-bubble"><Clipped text={b.text} /></div><span className="ct-owner-meta">{t('You, in {v0}, earlier', { v0: engineLabel(session) })}</span></div>
          : b.kind === 'bot' ? <BotPrompt key={b.seq} seq={b.seq} name={b.name ?? (b.botId && botName ? botName(b.botId) : 'A Bot')} text={b.text}>{sessionId && b.attachments?.length ? <div className="ct-sent">{b.attachments.map((a) => <SentFile key={a.id} sessionId={sessionId} a={a} />)}</div> : null}</BotPrompt>
          : b.kind === 'plan' ? (!devMode && (b.status === 'accepted' || b.status === 'rejected' || b.status === 'answered') ? null /* answered: the card leaves, like a chat card (lib/visibility isSettledCard) */ : <div key={b.seq} data-seq={b.seq} style={{ display: 'contents' }}><PlanCard s={session} row={b} text={b.text} onDone={onPlanDone} /></div>)
          : b.kind === 'turn' ? <TurnEnd key={b.seq} row={b} rw={p.rw} sessionId={sessionId} />
          : b.kind === 'divider' && b.setup ? <div key={b.seq} className="ct-reqcard" data-testid="ct-setup-card" data-state={b.setup.state} data-seq={b.seq}>
            <p className="ct-reqcard-head"><span className={`cs-dot ${b.setup.state === 'running' ? 'running' : b.setup.state === 'done' ? 'ready' : 'failed'}`} aria-hidden="true" /><strong>{t('Worktree setup')}</strong><span className="ct-divider-detail truncate">{b.detail}</span>{sessionId && <Button variant="ghost" size="sm" className="ct-divider-act" data-testid="ct-setup-terminal" onClick={() => emit('code:open-view', { sessionId, view: 'terminal' })}>{t('Open terminal')}</Button>}</p>
            {b.setup.log && <details className="ct-reqcard-log"><summary>{t('Details')}</summary><pre className="ct-task-detail">{visible(capped(b.setup.log, 4000))}</pre></details>}
          </div>
          : b.kind === 'divider' ? <div key={b.seq} className="ct-divider" role="separator" data-testid="ct-divider" data-seq={b.seq}><span>{b.text}</span>{b.detail && <span className="ct-divider-detail">{b.detail}</span>}
            {(b.open || (b.openParent && session.delegatedBy)) && <Button variant="ghost" size="sm" className="ct-divider-act" data-testid="ct-divider-open" onClick={() => openSession((b.open ?? session.delegatedBy)!, session.agentId, b.detail?.split(' \u00b7 ')[0] || b.text, true)}>{t('Open chat')}</Button>}
            {b.limit && sessionId && limitUntil(session) && p.items.findLast((i) => i.kind === 'row' && i.row.kind === 'divider' && i.row.limit)?.seq === b.seq && <Button variant="ghost" size="sm" className="ct-divider-act" data-testid="ct-divider-resume" onClick={() => { void codeApi.resumeNow(sessionId) }}>{t('Resume now')}</Button>}
            {b.resume && sessionId && !session.live && session.state === 'idle' && !session.queuePaused && p.items.findLast((i) => i.kind === 'row' && i.row.kind === 'divider' && i.row.resume)?.seq === b.seq && <Button variant="ghost" size="sm" className="ct-divider-act" data-testid="ct-divider-continue" onClick={() => emit('code-resume', { sessionId })}>{t('Resume')}</Button>}</div>
          : b.kind === 'task' ? (b.detail ? <details key={b.seq} className="ct-line task" data-seq={b.seq}><summary>{visible(b.text)}</summary><pre className="ct-task-detail">{visible(capped(b.detail, 4000))}</pre></details> : <p key={b.seq} className="ct-line task" data-seq={b.seq}>{visible(b.text)}</p>)
          : b.kind === 'media' ? (sessionId ? <MediaRow key={b.seq} seq={b.seq} sessionId={sessionId} items={b.items} caption={b.caption} onOpenPage={(m) => openPageTab(session, m)} /> : null)
          : b.kind === 'mcpapp' ? (sessionId ? <div key={b.seq} className="ct-mcpapp" data-seq={b.seq}><McpAppCard data={{ ref: b.ref, title: b.title, base: appBase(sessionId) }} state="done" createdAt={0} act={async () => false} /><Button variant="ghost" size="sm" data-testid="ct-mcpapp-open" onClick={() => openAppTab(session, b.ref, b.title)}>{t('Open in panel')}</Button></div> : null)
          : b.kind === 'workflow' ? <WorkflowBlock key={b.seq} row={b} session={session} sessionId={sessionId} />
          : b.kind === 'ask' ? <QuestionRow key={b.seq} row={b} />
          : b.kind === 'note' ? <p key={b.seq} className={`ct-line ${b.kind}`} data-seq={b.seq}>{visible(b.text)}</p>
          : null
      }
    }
  }
}

/** The session's transcript in a centred lane: assistant text on the page, owner messages as right-aligned bubbles, flat tool rows, a quiet note after a stopped or failed turn. Only the latest rows are drawn; "Show earlier" adds more. */
export function Transcript({ onQueued, events, botName, session, waitingPlan, onPlanDone, onFork, onDiff, sessionId, partial, sendNow }: { /** Opens the Diff view from a turn's Changes card, an edit row or a commit sha; absent = no button. */ onDiff?(nav?: DiffNav): void; /** Edit or Remove under a waiting message (by its log position). */ onQueued?(seq: number, action: 'edit' | 'remove'): void; /** Held messages while a turn runs: a Send now button under them delivers them as a steer. */ sendNow?: { busy: boolean; run(): void }; events: CodeEvent[]; botName?(id: string): string; session: CodeSession; /** The ExitPlanMode call the session waits on ('*' when its id is unknown: the latest plan row). */ waitingPlan?: string; onPlanDone(): void; /** "Fork from here" on a finished turn; absent = no button. */ onFork?(turn: number): void; /** For the thumbnails of files sent with a message. */ sessionId?: string; /** The turn's text streaming in. */ partial?: string | null }) {
  const { devMode, settings } = useApp()
  const showTools = toolCalls(settings, 'code') !== 'hidden'
  const side = useMemo(() => sideStart(devMode ? events : events.filter((e) => !isEngineNote(e)), session), [events, devMode, session.sideOf, session.prompt]) // eslint-disable-line react-hooks/exhaustive-deps -- engine plumbing notes are Dev mode only
  const shown = side.events
  const rows = useMemo(() => buildRows(shown, { engine: session.engine, paused: session.queuePaused }), [shown, session.engine, session.queuePaused])
  const known = useMemo(() => [...reportedModels(shown).values()], [shown])
  const [limit, setLimit] = useState(WINDOW)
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
    if (!k.follow) seekRow(el, k)
    lastTop.current = el.scrollTop // the clamped value, or the first scroll event would read as the reader moving up
    if (k.follow) return
    const raf = requestAnimationFrame(() => { if (!stick.current && seekRow(el, k)) lastTop.current = el.scrollTop }) // again once the rows around it have their real heights
    return () => cancelAnimationFrame(raf)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, on mount
  useLayoutEffect(() => { // closing: note the row in view, while the lane is still there to measure
    const el = box.current
    return () => { if (el && sessionId && !stick.current) keepScroll(sessionId, el.scrollTop, false, rowInView(el)) }
  }, [sessionId])
  const pin = () => { const el = box.current; if (el && stick.current) { pinned.current = performance.now(); el.scrollTop = el.scrollHeight } }
  useLayoutEffect(pin, [rows.length]) // before paint: the window dropping old rows above moves the box (scroll anchoring); pinned at once, that is not the reader. All the way: a row as tall as the one dropped leaves the lane its height, and the observer below silent
  useEffect(() => { // the running-status row under the transcript shrinks the box, and a live row or a streamed result grows the lane without a new row: keep the foot in view while following
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(pin)
    ro.observe(el)
    if (lane.current) ro.observe(lane.current)
    return () => ro.disconnect()
  }, [])
  // A plan the session waits on is the ask at the foot of the tab, not a row here; a pending approval is a row at the foot of the work (its buttons are the card under the transcript).
  const w = session.waiting
  const live = session.live && session.state === 'running'
  const approval = w?.kind === 'approval' && !waitingPlan && w.toolName !== 'ExitPlanMode' ? { title: w.title.split('\n')[0]!, ...((w.command ?? w.detail) ? { command: w.command ?? w.detail } : {}) } : undefined
  const asking = w?.kind === 'question' ? w.entryId : undefined
  const built = useMemo(() => buildTimeline(shown, { engine: session.engine, live, open: session.live, paused: session.queuePaused, waitingPlan, asking, ...(approval ? { approval } : {}) }), [shown, session.engine, live, session.live, session.queuePaused, waitingPlan, asking, approval?.title, approval?.command]) // eslint-disable-line react-hooks/exhaustive-deps
  // The helpers this session started, from their own records (one level deep: a helper never starts another), read again when the log grows.
  const [helpers, setHelpers] = useState<CodeLineageItem[]>([])
  useEffect(() => {
    if (!sessionId || session.delegatedBy) return
    let live = true
    const t = setTimeout(() => void detailsApi.lineage(sessionId).then((l) => { if (live) setHelpers(l.filter((x) => x.relation === 'Helper')) }).catch(() => undefined), 1500)
    return () => { live = false; clearTimeout(t) }
  }, [sessionId, session.delegatedBy, events.length])
  const zen = settings.toolCallFilter === 'zen', failuresOnly = toolCalls(settings, 'code') === 'failures' // Settings > Chat: Failures only keeps failures; Zen drops work rows and the narration between turns' first and last replies
  const [finding, setFinding] = useState(false) // ⌘F: Zen is lifted meanwhile, so a match in a hidden reply can be shown
  const [target, setTarget] = useState<number | null>(null)
  const findable = useMemo(() => (finding ? foldNotes(rows) : []), [finding, rows]) // what is on screen: a question and its answer are one match, folded notes none
  const withHelpers = useMemo(() => withHelperRows(built, helpers), [built, helpers])
  const all = useMemo(() => (zen && !finding ? zenItems(withoutWork(withHelpers)) : showTools ? (failuresOnly ? withoutWork(withHelpers, true) : withHelpers) : withoutWork(withHelpers)), [withHelpers, showTools, zen, failuresOnly, finding])
  const at = useMemo(() => (target === null ? -1 : holder(all, target)), [all, target])
  if (at >= 0 && all.length - at > limit) setLimit(all.length - at) // the find bar's current match is always drawn: widened here, not in an effect, or each new reply takes its row away for a moment
  const list = useMemo(() => all.slice(-limit), [all, limit])
  const goTo = useCallback((match: Range) => { // where it lands says whether the foot is followed; the scroll event it causes must not read the rows drawn above as a move of the reader's
    const b = box.current!
    reveal(match, b)
    stick.current = b.scrollHeight - b.scrollTop - b.clientHeight <= 1; lastTop.current = b.scrollTop
  }, [])
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || e.code !== 'KeyF' || !wrap.current?.offsetParent) return // hidden tab: not ours
      const at = document.activeElement
      if (at && at !== document.body && !wrap.current.parentElement?.contains(at)) return // a page, an editor or another pane owns its own find
      if (at?.closest('.find-bar, .cm-editor, .monaco-editor')) return
      e.preventDefault(); setFinding(true)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  // Items that arrive while the tab is open rise in; what was there when it opened, or pages in from "Show earlier", just appears.
  const top = useRef<number | null>(null)
  const born = useRef(new Set<number>())
  const fresh = useMemo(() => { const f = freshSeqs(top.current, all); top.current = f.top; for (const q of f.fresh) born.current.add(q); return new Set(born.current) }, [all])
  // The parent re-renders per streamed token with new callbacks: read them through refs so the drawn rows (memoized below) stay put.
  const cb = useRef({ onPlanDone, onQueued, onFork, botName, onDiff })
  cb.current = { onPlanDone, onQueued, onFork, botName, onDiff }
  const planDone = useCallback(() => cb.current.onPlanDone(), [])
  const queuedAct = useCallback((seq: number, action: 'edit' | 'remove') => cb.current.onQueued?.(seq, action), [])
  const fork = useCallback((turn: number) => cb.current.onFork?.(turn), [])
  const name = useCallback((id: string) => cb.current.botName?.(id) ?? 'A Bot', [])
  const diff = useCallback((nav?: DiffNav) => cb.current.onDiff?.(nav), [])
  const ranges = useMemo(() => rewoundRanges(events), [events])
  const settledNow = session.state !== 'running' && session.state !== 'waiting' && session.state !== 'queued' // a live session between turns can be rewound too (the server closes its process first)
  const fg = foregroundWait(shown, { queued: rows.some((r) => r.kind === 'owner' && r.queued && !r.undelivered), live, open: session.live }) // foreground agents hold a queued message until they return
  const turnRows = rows.filter((r) => r.kind === 'turn').length
  const [points, setPoints] = useState<Point[]>([])
  const [none, setNone] = useState<string | undefined>()
  const [lb, setLb] = useState<{ items: LbItem[]; index: number; opener: HTMLElement } | null>(null)
  const [rewindTurn, setRewindTurn] = useState<{ turn: number; edit?: string } | null>(null)
  useEffect(() => { // the point is recorded just after the turn settles: ask again shortly
    if (!sessionId || !settledNow) { setPoints([]); setNone(undefined); return }
    let on = true
    const load = () => codeApi.rewindPoints(sessionId).then((r) => { if (on) { setPoints(r.points); setNone(r.none) } }, () => { if (on) { setPoints([]); setNone(undefined) } })
    void load()
    const t = setTimeout(() => void load(), 1500)
    return () => { on = false; clearTimeout(t) }
  }, [sessionId, settledNow, turnRows, ranges.length])
  /** Jump to the owner message before/after the one at the top of the view. */
  const stepTurn = (dir: -1 | 1) => {
    const b = box.current
    if (!b) return
    stick.current = false
    const at = b.getBoundingClientRect().top
    const tops = [...b.querySelectorAll<HTMLElement>('.ct-owner:not(.ct-queue-row)')].map((el) => el.getBoundingClientRect().top - at)
    const t = dir < 0 ? tops.findLast((y) => y < -4) : tops.find((y) => y > 4)
    if (t !== undefined) b.scrollTo({ top: b.scrollTop + t, behavior: 'smooth' })
    else if (dir > 0) b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' })
  }
  const marks = useMemo(() => turnMarks(rows), [rows])
  const [onMark, setOnMark] = useState(0)
  const wantJump = useRef<number | null>(null)
  const scrollToTurn = (seq: number, smooth: boolean): boolean => {
    const b = box.current, el = b?.querySelector<HTMLElement>(`.ct-owner[data-seq="${seq}"]`)
    if (!b || !el) return false
    b.scrollTo({ top: b.scrollTop + el.getBoundingClientRect().top - b.getBoundingClientRect().top, behavior: smooth ? 'smooth' : 'auto' })
    return true
  }
  /** A mark on the rail (or a step): scroll to that owner message, drawing the rows above first when the window dropped them. */
  const jumpMark = (i: number, smooth = false) => {
    const m = marks[i]
    if (!m) return
    stick.current = false
    setOnMark(i)
    if (scrollToTurn(m.seq, smooth)) return
    const at = holder(all, m.seq)
    if (at >= 0) { wantJump.current = m.seq; setLimit(all.length - at) }
  }
  useLayoutEffect(() => { if (wantJump.current !== null) { const q = wantJump.current; wantJump.current = null; scrollToTurn(q, false) } }, [limit]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // the mark the view is on follows the scroll
    const b = box.current
    if (!b || marks.length < 2) return
    let raf = 0
    const read = () => { raf = 0; const top = b.getBoundingClientRect().top; setOnMark(activeMark(marks.map((m) => { const el = b.querySelector<HTMLElement>(`.ct-owner[data-seq="${m.seq}"]`); return el ? el.getBoundingClientRect().top - top : -1e9 }))) }
    const sched = () => { if (!raf) raf = requestAnimationFrame(read) }
    b.addEventListener('scroll', sched, { passive: true })
    sched()
    return () => { b.removeEventListener('scroll', sched); if (raf) cancelAnimationFrame(raf) }
  }, [marks, limit])
  useEffect(() => on('code:step-turn', (d) => { const x = d as { dir: -1 | 1; done?: boolean } | undefined; if (x && wrap.current?.offsetParent && !x.done) { stepTurn(x.dir); x.done = true } }), []) // eslint-disable-line react-hooks/exhaustive-deps -- the bindable Previous turn / Next turn keys (Settings > Keybindings)
  const hasFork = !!onFork
  const lastTurn = useMemo(() => rows.filter((r) => r.kind === 'turn').pop()?.seq, [rows])
  const rw = useMemo(() => (settledNow && (points.length || none) ? { points: points.filter((p) => !ranges.some(([a, b]) => p.seq > a && p.seq < b)), onRewind: (turn: number) => setRewindTurn({ turn }), onEdit: (turn: number, text: string) => setRewindTurn({ turn, edit: text }), ...(hasFork ? { onFork: fork } : {}), ...(none ? { none } : {}), lastSeq: lastTurn } : undefined), [settledNow, points, none, ranges, hasFork, fork, lastTurn])
  const diffOpen = useMemo(() => (onDiff ? (path: string, seq: number) => diff({ mode: 'turn', turn: pointFor(seq, rw?.points ?? [])?.turn, path: relPath(path, session.cwd) }) : undefined), [onDiff, diff, rw, session.cwd]) // the turn is known once its rewind point is
  const offFoot = useCallback(() => { stick.current = false }, []) // resizing an output: following the foot would slide the handle away from the pointer
  const cardBelow = needsYou(session) && !!approval && !!w?.approvalId
  const hasQueued = !!onQueued, hasBot = !!botName, hasDiff = !!onDiff
  const drawn = useMemo(() => runsOf(list, ranges).map((run, i) => run.rewound
    ? <div key={`rw${i}`} className="ct-rewound" data-testid="rewound-run"><p className="ct-rewound-label">{t('Rewound')}</p><Rows items={run.items} session={session} sessionId={sessionId} botName={hasBot ? name : undefined} onPlanDone={planDone} live={false} /></div>
    : <Rows key={`ok${i}`} fresh={fresh} onDiff={hasDiff ? diff : undefined} known={known} onQueued={hasQueued ? queuedAct : undefined} wait={fg} items={run.items} session={session} sessionId={sessionId} botName={hasBot ? name : undefined} onPlanDone={planDone} live={live} rw={rw} cardBelow={cardBelow} />),
  [list, ranges, session, sessionId, hasBot, name, planDone, fresh, hasDiff, diff, known, hasQueued, queuedAct, fg, live, rw, cardBelow])
  return (
    <div className="ct-scroll-wrap" ref={wrap}>
    {finding && <CodingFind rows={findable} root={box} show={setTarget} goTo={goTo} onClose={() => setFinding(false)} />}
    {sessionId && <ReviewSelection root={box} sid={sessionId} mode="reply" session={session} />}
    <div className="ct-scroll" data-own-scroll ref={box} onWheel={(e) => { if (wheelUp(e, box.current!)) stick.current = false }} onTouchStart={(e) => { touchY.current = e.touches[0]?.clientY ?? 0 }} onTouchMove={(e) => { if (touchUp(touchY.current, e.touches[0]?.clientY ?? 0, e.target, box.current!)) stick.current = false }} onScroll={() => { const b = box.current!; const d = b.scrollHeight - b.scrollTop - b.clientHeight; /* our own pin can land a few px short while the lane settles: not the reader */ stick.current = stick.current && performance.now() - pinned.current < 200 && d < 40 ? true : nextFollow({ following: stick.current, prevTop: lastTop.current, top: b.scrollTop, distance: d, slack: 40 }); lastTop.current = b.scrollTop; if (sessionId) keepScroll(sessionId, b.scrollTop, stick.current) }}>
      <SideBriefCtx.Provider value={side.brief}>
      <FindTarget.Provider value={target}>
      <RowSession.Provider value={sessionId}>
      <DiffOpen.Provider value={diffOpen}>
      <Resized.Provider value={offFoot}>
      <div className="ct-lane" data-finding={target !== null || undefined} ref={lane} onClick={(e) => { const c = lane.current && collectImages(lane.current, e.target); if (c) setLb(c) }} onClickCapture={(e) => { if ((e.target as HTMLElement).closest('[aria-expanded]')) stick.current = false }}>
        {rows.length === 0 && <p className="hint ct-empty">{t('Nothing yet. It starts writing here.')}</p>}
        {all.length > list.length && <div><Button size="sm" variant="ghost" onClick={() => { stick.current = false; setLimit((n) => n + WINDOW) }}>{t('Show {v0} earlier ({v1} not shown)', { v0: Math.min(WINDOW, all.length - list.length), v1: (all.length - list.length).toLocaleString(localeTag()) })}</Button></div>}
        {drawn}
        {partial ? <PartialRow text={partial} /> : null}
        {sendNow && <div className="ct-owner ct-queue-row" data-testid="ct-queue"><Button size="sm" className="ct-queue-now" data-testid="ct-send-now" tip={fg ? 'Send it now: it stops the agents running and interrupts the step' : 'Send it now: it interrupts the step that is running'} aria-label={fg ? `Send now (stops ${agentCount(fg)})` : undefined} disabled={sendNow.busy} onClick={sendNow.run}>{fg ? `Send now (stops ${agentCount(fg)})` : t('Send now')}</Button></div>}
        {lb && sessionId && <Lightbox sessionId={sessionId} agentId={session.agentId} items={lb.items} index={lb.index} opener={lb.opener} onIndex={(i) => setLb({ ...lb, index: i })} onClose={() => setLb(null)} />}
        {rewindTurn !== null && sessionId && <RewindDialog id={sessionId} turn={rewindTurn.turn} edit={rewindTurn.edit} onClose={() => setRewindTurn(null)} onDone={() => { setRewindTurn(null); onPlanDone() }} />}
        <div />{/* the lane's gap under the last row */}
      </div>
      </Resized.Provider>
      </DiffOpen.Provider>
      </RowSession.Provider>
      </FindTarget.Provider>
      </SideBriefCtx.Provider>
    </div>
    {marks.length >= 2 && <TurnRail marks={marks} active={Math.min(onMark, marks.length - 1)} onJump={(i) => jumpMark(i)} />}
    {turnRows >= 2 && <div className="ct-turnnav" role="group" aria-label={t('Turn navigation')}>
      <Button variant="ghost" size="sm" icon="chevron" className="ct-turnnav-prev" data-testid="ct-prev-turn" aria-label={t('Previous turn')} tip="Previous turn" onClick={() => stepTurn(-1)} />
      <Button variant="ghost" size="sm" icon="chevron" className="ct-turnnav-next" data-testid="ct-next-turn" aria-label={t('Next turn')} tip="Next turn" onClick={() => stepTurn(1)} />
    </div>}
    {jumper.away && <JumpToLatest onClick={jumper.jump} />}
    </div>
  )
}
