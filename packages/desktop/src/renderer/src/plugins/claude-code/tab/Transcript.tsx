import type { CodeEvent } from '@boathouse/protocol'
import { useEffect, useMemo, useRef } from 'react'
import { Markdown } from '../../../components/Markdown'
import { Icon } from '../../../components/icons'
import { buildRows, editedFiles, type Row, type ToolRow } from './model'

function Tool({ r }: { r: ToolRow }) {
  const head = (
    <>
      <Icon name={r.file ? 'edit' : r.command ? 'terminal' : 'tool'} size={14} />
      <span className="ct-tool-sum truncate">{r.command ? <><span className="ct-prompt">$</span> {r.summary}</> : r.summary}</span>
      <span className="ct-tool-st">{r.status === 'running' ? 'running' : r.status === 'error' ? 'failed' : 'ok'}</span>
    </>
  )
  const out = r.tail?.trim() // only real output (stdout/stderr, a diff) earns a body; the summary already says the command or file
  if (!out) return <div className={`ct-tool flat ${r.status}`}><div className="ct-tool-head">{head}</div></div>
  return (
    <details className={`ct-tool ${r.status}`}>
      <summary>{head}</summary>
      <pre className="ct-tail" tabIndex={0}>{out}</pre>
    </details>
  )
}

/** The session's transcript: assistant text, collapsed tool rows, turn and note lines. `hideTools` folds the tool rows into one "N tool calls" line like T3's activity log. */
export function Transcript({ events, hideTools }: { events: CodeEvent[]; hideTools: boolean }) {
  const rows = useMemo(() => buildRows(events), [events])
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => { if (stick.current) end.current?.scrollIntoView?.({ block: 'end' }) }, [rows.length, hideTools])
  const shown: Row[] = hideTools ? rows.filter((r) => r.kind !== 'tool') : rows
  const tools = rows.length - rows.filter((r) => r.kind !== 'tool').length
  const files = editedFiles(rows)
  return (
    <div className="ct-scroll" ref={box} onScroll={() => { const b = box.current!; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 48 }}>
      {rows.length === 0 && <p className="hint ct-empty">Nothing yet. It starts writing here.</p>}
      {hideTools && tools > 0 && <p className="ct-folded">{tools} tool {tools === 1 ? 'call' : 'calls'} hidden{files.length ? ` · ${files.length} ${files.length === 1 ? 'file' : 'files'} edited` : ''}</p>}
      {shown.map((r) => r.kind === 'text' ? <div key={r.seq} className="ct-text"><Markdown text={r.text} /></div>
        : r.kind === 'tool' ? <Tool key={r.seq} r={r} />
        : <p key={r.seq} className={`ct-line ${r.kind}`}>{r.text}</p>)}
      <div ref={end} />
    </div>
  )
}
