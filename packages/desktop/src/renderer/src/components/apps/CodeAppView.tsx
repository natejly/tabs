import type { AppRow } from '@grokbot/protocol'
import { useApp } from '../../context'
import { useCode } from '../code/hooks'

/** Claude Code's Apps card: session counts and a way into the panel (where the repos are set up). */
export function CodeAppView(_: { plugin: AppRow; onChanged(): void }) {
  const { summary: s } = useCode()
  const { openBeside } = useApp()
  const open = () => openBeside({ type: 'code', id: 'home', title: 'Claude Code' })
  return (
    <section className="card row gap">
      <span className="grow">{s ? `${s.active} running, ${s.queued} queued${s.waiting ? `, ${s.waiting} waiting for you` : ''}` : 'Sessions run on this Mac in a repo you choose.'}</span>
      <button type="button" className="btn sm primary" onClick={open}>Open</button>
    </section>
  )
}
CodeAppView.showWhenNotReady = true
