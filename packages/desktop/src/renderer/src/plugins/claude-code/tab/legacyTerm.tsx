import { CodeTab } from '../../../components/CodeTab'
import type { TabCtx } from './index'

const noop = () => {}
/** The existing terminal tab (watch-only until its own Take over, Stop, Open in editor) as the Terminal view, until the Terminal PR replaces it. */
export default function LegacyTerm({ session }: TabCtx) {
  return <CodeTab tab={{ id: `codeview:terminal:${session.id}`, kind: 'codeview', botId: session.agentId, ref: session.id, title: session.title }} focused close={noop} setTitle={noop} setDirty={noop} />
}
