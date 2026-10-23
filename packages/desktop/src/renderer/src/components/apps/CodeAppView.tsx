import type { AppRow } from '@boathouse/protocol'
import { useApp } from '../../context'
import { useCode } from '../code/hooks'

/** The Claude Code app's page: session counts, the panel. Your Bot starts sessions from chat. */
export function CodeAppView(_: { plugin: AppRow; onChanged(): void }) {
  const { summary: s } = useCode()
  const { advancedMode } = useApp()
  return (
    <section className="card row gap">
      <span className="grow">{advancedMode && s ? `${s.active} running, ${s.queued} queued${s.waiting ? `, ${s.waiting} waiting for you` : ''}` : 'Your Bot starts Claude Code sessions from chat.'}</span>
    </section>
  )
}
CodeAppView.showWhenNotReady = true
