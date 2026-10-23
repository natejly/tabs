import type { AppRow } from '@grokbot/protocol'
import { useApp } from '../../context'
import { codeStore } from '../../lib/code/store'
import { useCode } from '../code/hooks'

/** The Claude Code app's page: session counts, the panel, and the new-session flow (which asks for a repo folder when none is set up). */
export function CodeAppView(_: { plugin: AppRow; onChanged(): void }) {
  const { summary: s } = useCode()
  const { openBeside } = useApp()
  const open = () => openBeside({ type: 'code', id: 'home', title: 'Claude Code' })
  const start = () => { open(); codeStore.requestNew({ prompt: '' }) }
  return (
    <section className="card row gap">
      <span className="grow">{s ? `${s.active} running, ${s.queued} queued${s.waiting ? `, ${s.waiting} waiting for you` : ''}` : 'The Claude Code app runs sessions on this Mac in a repo you choose.'}</span>
      <button type="button" className="btn sm" onClick={open}>Open</button>
      <button type="button" className="btn sm primary" onClick={start}>New session</button>
    </section>
  )
}
CodeAppView.showWhenNotReady = true
