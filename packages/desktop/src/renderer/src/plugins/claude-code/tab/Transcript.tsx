import type { CodeEvent } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { capped, visible } from './clean'
import { buildRows, editedFiles, type Row, type ToolRow } from './model'
import { PlainMarkdown } from './PlainMarkdown'

const WINDOW = 300

function Tool({ r }: { r: ToolRow }) {
  const head = (
    <>
      <Icon name={r.file ? 'edit' : r.command ? 'terminal' : 'tool'} size={14} />
      <span className="ct-tool-sum truncate">{r.command ? <><span className="ct-prompt">$</span> {visible(r.summary)}</> : visible(r.summary)}</span>
      <span className="ct-tool-st">{r.status === 'running' ? 'running' : r.status === 'error' ? 'failed' : 'ok'}</span>
    </>
  )
  const out = r.tail?.trim() // only real output (stdout/stderr, a diff) earns a body; the summary already says the command or file
  if (!out) return <div className={`ct-tool flat ${r.status}`}><div className="ct-tool-head">{head}</div></div>
  return (
    <details className={`ct-tool ${r.status}`}>
      <summary>{head}</summary>
      <pre className="ct-tail" tabIndex={0}>{visible(capped(out, 8000))}</pre>
    </details>
  )
}

/** The session's transcript: assistant text, collapsed tool rows, turn and note lines. `hideTools` folds the tool rows into one "N tool calls" line like T3's activity log. Only the latest rows are drawn; "Show earlier" adds more. */
export function Transcript({ events, hideTools }: { events: CodeEvent[]; hideTools: boolean }) {
  const rows = useMemo(() => buildRows(events), [events])
  const [limit, setLimit] = useState(WINDOW)
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => { if (stick.current) end.current?.scrollIntoView?.({ block: 'end' }) }, [rows.length, hideTools])
  const all: Row[] = hideTools ? rows.filter((r) => r.kind !== 'tool') : rows
  const shown = all.slice(-limit)
  const tools = rows.length - rows.filter((r) => r.kind !== 'tool').length
  const files = editedFiles(rows)
  return (
    <div className="ct-scroll" ref={box} onScroll={() => { const b = box.current!; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 48 }}>
      {rows.length === 0 && <p className="hint ct-empty">Nothing yet. It starts writing here.</p>}
      {all.length > shown.length && <div><Button size="sm" variant="ghost" onClick={() => { stick.current = false; setLimit((n) => n + WINDOW) }}>Show {Math.min(WINDOW, all.length - shown.length)} earlier ({(all.length - shown.length).toLocaleString('en-US')} not shown)</Button></div>}
      {hideTools && tools > 0 && <p className="ct-folded">{tools} tool {tools === 1 ? 'call' : 'calls'} hidden{files.length ? ` · ${files.length} ${files.length === 1 ? 'file' : 'files'} edited` : ''}</p>}
      {shown.map((r) => r.kind === 'text' ? <div key={r.seq} className="ct-text"><PlainMarkdown text={visible(capped(r.text))} /></div>
        : r.kind === 'tool' ? <Tool key={r.seq} r={r} />
        : <p key={r.seq} className={`ct-line ${r.kind}`}>{visible(r.text)}</p>)}
      <div ref={end} />
    </div>
  )
}
