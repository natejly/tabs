import { useApp } from '../context'
import type { TabViewProps } from '../lib/tabKinds'
import { EmptyState } from '../ui'
import { SubagentThread } from './SubagentThread'
import { t } from '../../../shared/i18n'

/** A subagent's read-only conversation as a tab of its own (opened from a card in Details). Back closes the tab. */
export function SubagentTab({ tab }: TabViewProps) {
  const { tasks, agents } = useApp()
  const task = tasks.find((t) => t.id === tab.ref && t.kind === 'subagent')
  const agent = agents.find((a) => a.id === tab.botId)
  if (!task || !agent) return <EmptyState title={t('This subagent is gone')} />
  return <div className="stage-panel"><SubagentThread agentId={agent.id} task={task} sessionId={task.sessionId ?? agent.currentSessionId} /></div>
}
