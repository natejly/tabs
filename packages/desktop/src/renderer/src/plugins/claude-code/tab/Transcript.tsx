import { engineLabel, type CodeEvent, type CodeSession } from '@boathouse/protocol'
import { nextFollow, touchUp, wheelUp } from '../../../lib/followScroll'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../../components/icons'
import { PreviewCard } from '../../../components/PreviewCard'
import { findPreviewUrls } from '../../../../../shared/previewUrl'
import { Button, Spinner } from '../../../ui'
import { capped, visible } from './clean'
import { buildRows, drawable, summarize, type Row, type ToolRow } from './model'
import { SentFile } from './ComposerExtras'
import { PlainMarkdown } from './PlainMarkdown'
import { PlanCard } from './PlanCard'

const WINDOW = 300
const GROUP_MIN = 4

/** One flat work-log row (T3's idiom): icon cell, muted one-line label, chevron when it has output. Only real output (stdout/stderr, a diff) earns a body. */
function Tool({ r }: { r: ToolRow }) {
  const head = (
    <>
      <span className={`ct-ico ${r.status}`}><Icon name={r.status === 'error' ? 'x' : r.file ? 'edit' : r.command ? 'terminal' : 'tool'} size={14} /></span>
      {r.agent && <span className="ct-agent" title="Made by a subagent">{visible(r.agent)}</span>}
      <span className="ct-tool-sum truncate">{r.command ? <><span className="ct-prompt">$</span> {visible(r.summary)}</> : visible(r.summary)}</span>
      {r.status === 'running' && <Spinner label="Running" />}
      {r.status === 'error' && <span className="ct-tool-st">failed</span>}
    </>
  )
  const out = r.tail?.trim()
  if (!out) return <div className={`ct-tool flat ${r.status}`}><div className="ct-tool-head">{head}</div></div>
  return (
    <details className={`ct-tool ${r.status}`}>
      <summary>{head}<Icon name="chevron" size={12} /></summary>
      <pre className="ct-tail" tabIndex={0}>{visible(capped(out, 8000))}</pre>
    </details>
  )
}

/** Consecutive tool rows fold under one summary line once there are enough of them; the live (last) group and any with a failure stay open. */
function Group({ tools, live }: { tools: ToolRow[]; live: boolean }) {
  const failures = tools.filter((t) => t.status === 'error').length
  const failed = failures > 0
  return (
    <details className="ct-group" open={live || failed}>
      <summary><Icon name="tool" size={14} /><span className="ct-group-sum truncate">{summarize(tools)}</span>{failed && <span className="ct-tool-st">{failures} failed</span>}<Icon name="chevron" size={12} /></summary>
      <div className="ct-group-rows">{tools.map((t) => <Tool key={t.seq} r={t} />)}</div>
    </details>
  )
}

type Block = Row | { kind: 'group'; seq: number; tools: ToolRow[] }
function blocks(rows: Row[]): Block[] {
  const out: Block[] = []
  let run: ToolRow[] = []
  const flush = () => { if (run.length >= GROUP_MIN) out.push({ kind: 'group', seq: run[0]!.seq, tools: run }); else out.push(...run); run = [] }
  for (const r of rows) { if (r.kind === 'tool') run.push(r); else { flush(); out.push(r) } }
  flush()
  return out
}

/** The session's transcript in a centred lane: assistant text on the page, owner messages as right-aligned bubbles, flat tool rows, hairline turn dividers. Only the latest rows are drawn; "Show earlier" adds more. */
export function Transcript({ events, botName, session, waitingPlan, onPlanDone, sessionId }: { events: CodeEvent[]; botName?(id: string): string; session: CodeSession; /** The ExitPlanMode call the session waits on ('*' when its id is unknown: the latest plan row). */ waitingPlan?: string; onPlanDone(): void; /** For the thumbnails of files sent with a message. */ sessionId?: string ; }) {
  const rows = useMemo(() => buildRows(events, { engine: session.engine }), [events, session.engine])
  const [limit, setLimit] = useState(WINDOW)
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const lastTop = useRef(0)
  const touchY = useRef(0)
  useEffect(() => { if (stick.current) end.current?.scrollIntoView?.({ block: 'end' }) }, [rows.length])
  useEffect(() => { // the running-status row mounting under the transcript shrinks the box without a new row: keep the foot in view
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // A plan the session is waiting on is the ask at the foot of the tab, not a row here.
  const all: Row[] = drawable(rows, waitingPlan)
  const shown = all.slice(-limit)
  const list = useMemo(() => blocks(shown), [shown])
  const lastGroup = list.findLastIndex((b) => b.kind === 'group')
  // A dev server prints its address over and over, and its pages link to each other: one "Open preview" per server (origin), the first address seen, from finished assistant text and tool output (rows are finished events), at the foot. ponytail: 4 chips at most, a project with more servers opens them from chat.
  const servers = useMemo(() => { const seen = new Set<string>(); return rows.flatMap((r) => (r.kind === 'text' ? findPreviewUrls(r.text) : r.kind === 'tool' && r.tail ? findPreviewUrls(r.tail) : [])).filter((u) => { const o = new URL(u).origin; return !seen.has(o) && !!seen.add(o) }).slice(0, 4) }, [rows])
  return (
    <div className="ct-scroll" ref={box} onWheel={(e) => { if (wheelUp(e, box.current!)) stick.current = false }} onTouchStart={(e) => { touchY.current = e.touches[0]?.clientY ?? 0 }} onTouchMove={(e) => { if (touchUp(touchY.current, e.touches[0]?.clientY ?? 0, e.target, box.current!)) stick.current = false }} onScroll={() => { const b = box.current!; stick.current = nextFollow({ following: stick.current, prevTop: lastTop.current, top: b.scrollTop, distance: b.scrollHeight - b.scrollTop - b.clientHeight, slack: 48 }); lastTop.current = b.scrollTop }}>
      <div className="ct-lane">
        {rows.length === 0 && <p className="hint ct-empty">Nothing yet. It starts writing here.</p>}
        {all.length > shown.length && <div><Button size="sm" variant="ghost" onClick={() => { stick.current = false; setLimit((n) => n + WINDOW) }}>Show {Math.min(WINDOW, all.length - shown.length)} earlier ({(all.length - shown.length).toLocaleString('en-US')} not shown)</Button></div>}
        {list.map((b, i) => b.kind === 'text' ? <div key={b.seq} className="ct-text"><PlainMarkdown text={visible(capped(b.text))} /></div>
          : b.kind === 'group' ? <Group key={b.seq} tools={b.tools} live={i === lastGroup && i === list.length - 1} />
          : b.kind === 'tool' ? <Tool key={b.seq} r={b} />
          : b.kind === 'owner' ? <div key={b.seq} className="ct-owner">{sessionId && b.attachments?.length ? <div className="ct-sent">{b.attachments.map((a) => <SentFile key={a.id} sessionId={sessionId} a={a} />)}</div> : null}<div className="ct-bubble">{visible(capped(b.text, 4000))}</div><span className="ct-owner-meta">{b.queued ? 'Queued' : b.first ? '' : 'Steer'}</span></div>
          : b.kind === 'typed' ? <p key={b.seq} className="ct-typed"><span className="ct-typed-meta">Typed in terminal</span> {visible(capped(b.text, 4000))}</p>
          : b.kind === 'imported' ? <div key={b.seq} className="ct-owner ct-imported"><div className="ct-bubble">{visible(capped(b.text, 4000))}</div><span className="ct-owner-meta">You, in {engineLabel(session)}, earlier</span></div>
          : b.kind === 'bot' ? <div key={b.seq} className="ct-botsent"><p><strong>{b.name ?? (b.botId && botName ? botName(b.botId) : 'A Bot')} sent</strong> {visible(capped(b.text, 4000))}</p>{sessionId && b.attachments?.length ? <div className="ct-sent">{b.attachments.map((a) => <SentFile key={a.id} sessionId={sessionId} a={a} />)}</div> : null}</div>
          : b.kind === 'plan' ? <PlanCard key={b.seq} s={session} row={b} text={b.text} onDone={onPlanDone} />
          : b.kind === 'turn' ? <div key={b.seq} className="ct-divider" role="separator"><span>{visible(b.text)}</span></div>
          : <p key={b.seq} className={`ct-line ${b.kind}`}>{visible(b.text)}</p>)}
        {servers.map((u) => <PreviewCard key={u} text={u} agentId={session.agentId} />)}
        <div ref={end} />
      </div>
    </div>
  )
}
