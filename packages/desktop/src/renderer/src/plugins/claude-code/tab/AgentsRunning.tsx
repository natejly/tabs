import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'

/** "2 agents running" above the composer while subagents (background ones included) are going; a click scrolls to the first and opens it. */
export function AgentsRunning({ n }: { n: number }) {
  if (!n) return null
  const go = (e: React.MouseEvent<HTMLElement>) => {
    const card = e.currentTarget.parentElement?.querySelector<HTMLElement>('[data-agent-running]')
    card?.scrollIntoView({ block: 'center' })
    const head = card?.querySelector<HTMLElement>('.tl-agent-head[aria-expanded="false"]')
    head?.click()
  }
  return (
    <div className="ct-todos ct-agents" data-testid="ct-agents">
      <Button variant="ghost" size="sm" className="ct-todos-head" onClick={go}>
        <span className="tnum">{n} {n === 1 ? 'agent' : 'agents'} running</span>
        <Icon name="chevron" size={12} />
      </Button>
    </div>
  )
}
