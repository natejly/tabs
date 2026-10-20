import type { Agent, Entry } from '@grokbot/protocol'
import { runningStep } from '../../lib/groupEntries'

export function WorkingIndicator({ agent, entries }: { agent: Agent; entries: Entry[] }) {
  if (agent.status === 'idle') return null
  const fallback = agent.status === 'thinking' ? 'Thinking…' : agent.status === 'waiting' ? 'Waiting for your approval' : 'Working…'
  const step = runningStep(entries, agent.name) ?? fallback
  return (
    <div className="working" role="status" aria-live="polite">
      <span className="working-dots" aria-hidden="true"><i /><i /><i /></span>
      <span className="working-step truncate">{step}</span>
    </div>
  )
}
