import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'

/** "2 agents running" above the composer while subagents (background ones included) are going; a click scrolls to the first and opens it. */
export function AgentsRunning({ n, models }: { n: number; /** One line per running agent: its name and the model it runs on, the pill's hover. */ models?: string[] }) {
  if (!n) return null
  const go = (e: React.MouseEvent<HTMLElement>) => {
    const col = e.currentTarget.closest('.ct-agents')?.parentElement // the tab column: the transcript is a sibling of this pill
    const open = (el: Element | null | undefined) => { const h = el?.querySelector<HTMLElement>(':scope > .tl-agent-head[aria-expanded="false"]'); h?.click() }
    const top = col?.querySelector<HTMLElement>('[data-agent-running]')
    if (!top) return
    top.scrollIntoView({ block: 'center' })
    open(top) // a collapsed "N working" group first, so its cards render
    requestAnimationFrame(() => { const card = top.matches('.tl-agentgroup') ? top.querySelector<HTMLElement>('.tl-agent[data-agent-running]') : top; card?.scrollIntoView({ block: 'center' }); if (card !== top) open(card) })
  }
  return (
    <div className="ct-todos ct-agents" data-testid="ct-agents">
      <Button variant="ghost" size="sm" className="ct-todos-head" onClick={go} {...(models?.length ? { title: models.join('\n') } : {})}>
        <span className="tnum">{n} {n === 1 ? 'agent' : 'agents'} running</span>
        <Icon name="chevron" size={12} />
      </Button>
    </div>
  )
}
