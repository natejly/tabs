import type { AppRow } from '@grokbot/protocol'
import { useApp } from '../../context'
import { useCode } from '../code/hooks'

/** The Claude Code app's page: session counts, the panel. Your Bot starts sessions from chat. */
export function CodeAppView(_: { plugin: AppRow; onChanged(): void }) {
  const { summary: s } = useCode()
  const { openBeside } = useApp()
  const open = () => openBeside({ type: 'code', id: 'home', title: 'Claude Code' })
  return (
    <section className="card row gap">
      <span className="grow">{s ? `${s.active} running, ${s.queued} queued${s.waiting ? `, ${s.waiting} waiting for you` : ''}` : 'Your Bot starts Claude Code sessions on this Mac from chat.'}</span>
      <button type="button" className="btn sm" onClick={open}>Open</button>
    </section>
  )
}
CodeAppView.showWhenNotReady = true
