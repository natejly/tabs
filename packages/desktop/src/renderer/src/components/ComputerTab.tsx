import { useApp } from '../context'
import type { TabViewProps } from '../lib/tabKinds'
import { EmptyState } from '../ui'
import { ScreenCard } from '../plugins/computer/ScreenCard'
import { t } from '../../../shared/i18n'

/** The `computer` kind: the Bot's screen as a tab (`tab.ref` is the Bot's id). Watch-only until Take over; closing the tab never stops the computer. */
export function ComputerTab({ tab }: TabViewProps) {
  const { agents } = useApp()
  const agent = agents.find((a) => a.id === tab.ref)
  if (!agent) return <EmptyState title={t('This Bot is gone')} />
  return <div className="stage-panel computer-tab" data-testid="computer-tab"><ScreenCard key={agent.id} agent={agent} tab /></div>
}
