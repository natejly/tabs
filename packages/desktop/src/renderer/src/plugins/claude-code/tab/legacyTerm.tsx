import { controlOf } from '@boathouse/protocol'
import { SessionTerm } from '../CodeLog'
import { codeApi } from '../api'
import type { TabCtx } from './index'

/** The session's pty as the Terminal view (until the Terminal PR replaces it). It types only while the owner drives (the header's Take over); the server refuses the keys otherwise. */
export default function LegacyTerm({ session }: TabCtx) {
  const driving = controlOf(session).holder === 'owner'
  return (
    <div className="code-page" data-testid="code-term-view" data-driving={driving || undefined}>
      {!driving && session.live && <p className="hint">Watching. Take over from the session tab to type.</p>}
      <SessionTerm id={session.id} agentId={session.agentId} live={session.live} typing={driving} load={(after) => codeApi.term(session.id, after)} />
    </div>
  )
}
