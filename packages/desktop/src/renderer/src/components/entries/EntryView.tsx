import type { Entry } from '@grokbot/protocol'
import { useApp } from '../../context'
import { Markdown } from '../Markdown'
import { ApprovalCard } from './ApprovalCard'
import { ToolCard } from './ToolCard'

export function EntryView({ entry, showAuthor }: { entry: Entry; showAuthor: boolean }) {
  const { agents, openDocument } = useApp()
  const b = entry.body
  const author = showAuthor && entry.authorAgentId ? agents.find((a) => a.id === entry.authorAgentId) : undefined
  const byline = author ? <div className="byline">{author.emoji} {author.name}</div> : null

  switch (b.kind) {
    case 'user_message':
      return (
        <div className="row-user">
          <div className="bubble user">
            {b.initiator !== 'user' && <div className="byline">{b.initiator === 'routine' ? 'Routine' : 'Task'}</div>}
            {b.images?.map((im, i) => (
              <img key={i} className="thumb" alt="Attached" src={`data:${im.mediaType};base64,${im.dataBase64}`} />
            ))}
            {b.text && <div className="pre-wrap">{b.text}</div>}
          </div>
        </div>
      )
    case 'assistant_text':
      return (
        <div className="assistant">
          {byline}
          <Markdown text={b.text} />
          {b.streaming && <span className="cursor" aria-label="Writing" />}
        </div>
      )
    case 'thinking':
      return (
        <details className="thinking">
          <summary>{b.streaming ? 'Thinking…' : 'Thinking'}</summary>
          <div className="pre-wrap">{b.summary}</div>
        </details>
      )
    case 'tool_call':
      return <ToolCard tool={b} />
    case 'approval':
      return <ApprovalCard approval={b} />
    case 'routine_event':
      return (
        <div className="card slim">
          <span className="card-label">Routine {b.event}</span> <strong>{b.name}</strong>
        </div>
      )
    case 'task_event':
      return (
        <div className={`card slim task-${b.event}`}>
          <span className="card-label">
            {b.taskKind === 'subagent' ? 'Subagent' : 'Shell task'} {b.event}
          </span>{' '}
          <strong>{b.title}</strong>
          {b.result && <pre className="output">{b.result}</pre>}
        </div>
      )
    case 'document':
      return (
        <div className="card slim">
          <span className="card-label">Document</span> <strong>{b.title}</strong>{' '}
          <button className="btn small" onClick={() => openDocument(b.documentId)}>Open in Library</button>
        </div>
      )
    case 'notice':
      return <div className="notice">{b.text}</div>
    case 'error':
      return (
        <div className="card error-card" role="alert">
          <span className="card-label">Error</span> {b.message}
          {b.code && <span className="muted"> ({b.code})</span>}
        </div>
      )
  }
}
