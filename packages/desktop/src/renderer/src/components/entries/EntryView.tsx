import type { Entry } from '@grokbot/protocol'
import { useState } from 'react'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { Avatar, useNow } from '../../ui'
import { Icon } from '../icons'
import { Markdown } from '../Markdown'
import { ApprovalCard } from './ApprovalCard'
import { DigestCard } from './DigestCard'
import { ProactiveBadge } from './ProactiveBadge'
import { ToolCard } from './ToolCard'

const SYSTEM_LINE = { routine: 'Routine fired', heartbeat: 'Heartbeat check-in', task: 'Task update' } as const

const LONG = 12

/** A finished subagent's report: readable, not muted; long ones collapse behind Show more. */
function SubagentResult({ title, result }: { title: string; result: string }) {
  const [open, setOpen] = useState(false)
  const lines = result.split('\n'), long = lines.length > LONG
  return (
    <div className="subagent-result">
      <div className="subagent-head">Subagent finished · <strong>{title}</strong></div>
      <Markdown text={long && !open ? lines.slice(0, LONG).join('\n') + '\n\n…' : result} />
      {long && <button type="button" className="btn sm ghost" onClick={() => setOpen((v) => !v)}>{open ? 'Show less' : 'Show more'}</button>}
    </div>
  )
}

function Thinking({ summary, streaming }: { summary: string; streaming: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="thinking-row">
      <button type="button" className="thinking-head" aria-expanded={open} onClick={() => setOpen((v) => !v)} disabled={!summary}>
        <span className={`chev${open ? ' open' : ''}`}><Icon name="chevron" size={11} /></span>
        {streaming ? 'Thinking…' : 'Thinking'}
      </button>
      {open && summary && <div className="thinking-body pre-wrap">{summary}</div>}
    </div>
  )
}

function ArtifactCard({ entry, body: b }: { entry: Entry; body: Extract<Entry['body'], { kind: 'artifact' }> }) {
  const { openBeside } = useApp()
  const now = useNow(60_000)
  return (
    <div className="quiet-card">
      <span className="quiet-label"><Icon name={b.type === 'canvas' ? 'panel' : 'file'} size={13} /> {b.type === 'canvas' ? 'Canvas' : 'Document'}</span>
      <strong className="truncate">{b.title}</strong>
      <span className="hint">{b.version ? `v${b.version} · ` : ''}{formatRelative(entry.createdAt, now)}</span>
      <span className="spacer" />
      <button className="btn sm ghost" onClick={() => openBeside({ type: b.type, id: b.id, title: b.title }, entry.agentId)}>Open</button>
    </div>
  )
}

export function EntryView({ entry, showAuthor }: { entry: Entry; showAuthor: boolean }) {
  const { agents, openInLibrary, openBeside } = useApp()
  const b = entry.body
  const author = showAuthor && entry.authorAgentId ? agents.find((a) => a.id === entry.authorAgentId) : undefined
  const byline = author ? (
    <div className="byline"><Avatar agent={author} size="sm" /> <span>{author.name}</span></div>
  ) : null

  switch (b.kind) {
    case 'user_message':
      if (b.initiator !== 'user') {
        return (
          <div className="sysline">
            <span>{SYSTEM_LINE[b.initiator]}</span>
            {b.text && <details><summary className="sr-only">Show prompt</summary><div className="pre-wrap">{b.text}</div></details>}
          </div>
        )
      }
      return (
        <div className="row-user">
          <div className="bubble user">
            {b.images && b.images.length > 0 && (
              <div className="thumbs">
                {b.images.map((im, i) => (
                  <img key={i} className="thumb" alt="Attached" src={`data:${im.mediaType};base64,${im.dataBase64}`} />
                ))}
              </div>
            )}
            {b.text && <div className="pre-wrap">{b.text}</div>}
          </div>
        </div>
      )
    case 'assistant_text': {
      if (!b.text && b.streaming) return null
      // A subagent handoff is the parent speaking, not a proactive "Subagent / Held" card.
      const handoff = b.proactive?.source === 'task' && b.proactive.why.startsWith('Subagent')
      const held = handoff ? false : b.held
      const proactive = handoff ? undefined : b.proactive
      return (
        <div className={`assistant${held ? ' held' : ''}`}>
          {byline}
          {proactive && <ProactiveBadge source={proactive.source} why={proactive.why} held={held} />}
          {!proactive && held && <ProactiveBadge source="" why="" held />}
          <Markdown text={b.text} streaming={b.streaming} />
        </div>
      )
    }
    case 'thinking':
      return <Thinking summary={b.summary} streaming={b.streaming} />
    case 'tool_call':
      return <ToolCard tool={b} />
    case 'approval':
      return <ApprovalCard approval={b} />
    case 'routine_event':
      return (
        <div className="quiet-card">
          <span className="quiet-label">Routine {b.event}</span>
          <strong className="truncate">{b.name}</strong>
        </div>
      )
    case 'task_event':
      if (b.taskKind === 'subagent' && b.event === 'finished' && b.result) return <SubagentResult title={b.title} result={b.result} />
      return (
        <div className={`quiet-card task-${b.event}`}>
          <span className="quiet-label">{b.taskKind === 'subagent' ? 'Subagent' : 'Shell task'} {b.event}</span>
          <strong className="truncate">{b.title}</strong>
          {b.result && <details className="quiet-more"><summary>Result</summary><pre>{b.result}</pre></details>}
        </div>
      )
    case 'document':
      return (
        <div className="quiet-card">
          <span className="quiet-label"><Icon name="file" size={13} /> Document</span>
          <strong className="truncate">{b.title}</strong>
          <span className="spacer" />
          <button className="btn sm ghost" onClick={() => openBeside({ type: 'doc', id: b.documentId, title: b.title }, entry.agentId)}>Open</button>
          <button className="btn sm ghost" onClick={() => openInLibrary({ type: 'doc', id: b.documentId, title: b.title })}>Open in Library</button>
        </div>
      )
    case 'artifact':
      return <ArtifactCard entry={entry} body={b} />
    case 'notice':
      return <div className="notice"><span>{b.text}</span></div>
    case 'error':
      return (
        <div className="error-entry" role="alert">
          <span className="error-entry-ico"><Icon name="x" size={14} /></span>
          <span className="grow">{b.message}{b.code && <span className="muted"> ({b.code})</span>}</span>
        </div>
      )
    case 'digest':
      return <DigestCard digest={b} />
  }
}
