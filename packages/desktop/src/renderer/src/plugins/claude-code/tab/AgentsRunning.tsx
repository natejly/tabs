import { Icon } from '../../../components/icons'
import { Button, MenuTrigger, type MenuEntry } from '../../../ui'
import { t } from '../../../../../shared/i18n'

/** "2 agents running" above the composer while subagents (background ones included) are going; a click scrolls to the first and opens it. */
export function AgentsRunning({ n, models, agents, onOpen }: { n: number; /** The running agents (Agent call id and name): the pill lists them, and a pick opens that agent's tab. */ agents?: { id: string; label: string }[]; onOpen?(id: string): void; /** One line per running agent: its name and the model it runs on, the pill's hover. */ models?: string[] }) {
  if (!n) return null
  const go = (from: HTMLElement | null) => {
    const col = from?.closest('.ct-agents')?.parentElement // the tab column: the transcript is a sibling of this pill
    const open = (el: Element | null | undefined) => { const h = el?.querySelector<HTMLElement>(':scope > .tl-agent-head[aria-expanded="false"]'); h?.click() }
    const top = col?.querySelector<HTMLElement>('[data-agent-running]')
    if (!top) return
    top.scrollIntoView({ block: 'center' })
    open(top) // a collapsed "N working" group first, so its cards render
    requestAnimationFrame(() => { const card = top.matches('.tl-agentgroup') ? top.querySelector<HTMLElement>('.tl-agent[data-agent-running]') : top; card?.scrollIntoView({ block: 'center' }); if (card !== top) open(card) })
  }
  const body = (p: { onClick(): void; ref?: React.Ref<HTMLButtonElement>; [k: string]: unknown }) => (
    <Button variant="ghost" size="sm" className="ct-todos-head" {...(models?.length ? { title: models.join('\n') } : {})} {...p}>
      <span className="tnum">{t('{n} {v1} running', { n, v1: n === 1 ? 'agent' : 'agents' })}</span>
      <Icon name="chevron" size={12} />
    </Button>
  )
  if (!agents?.length || !onOpen) return <div className="ct-todos ct-agents" data-testid="ct-agents">{body({ onClick: () => go(document.querySelector('.ct-agents')) })}</div>
  const items: MenuEntry[] = [...agents.map((a): MenuEntry => ({ label: a.label, icon: 'asterisk', onSelect: () => onOpen(a.id) })), 'sep', { label: t('Show in transcript'), onSelect: () => go(document.querySelector('.ct-agents')) }]
  return (
    <div className="ct-todos ct-agents" data-testid="ct-agents">
      <MenuTrigger items={items} label={t('Running agents')} side="top">{(t) => body(t as never)}</MenuTrigger>
    </div>
  )
}
