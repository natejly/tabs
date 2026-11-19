import { SessionTerm } from '../CodeLog'
import { codeApi } from '../api'
import type { TabCtx } from './index'

/** The session's pty as the Terminal view (until the Terminal PR replaces it). The owner may always type (the server's terminal routes are owner-only; phones watch). */
export default function LegacyTerm({ session }: TabCtx) {
  return (
    <div className="code-page" data-testid="code-term-view">
      <SessionTerm id={session.id} agentId={session.agentId} live={session.live} load={(after) => codeApi.term(session.id, after)} />
    </div>
  )
}
