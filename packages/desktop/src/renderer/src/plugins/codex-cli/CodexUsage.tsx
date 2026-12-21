import type { CodeSession } from '@boathouse/protocol'
import { PlanBars } from '../../components/PlanBars'
import '../../components/planbars.css'
import { useLiveStatus } from '../../lib/useLiveStatus'
import { codexApi } from './api'
import { t } from '../../../../shared/i18n'

/** The ChatGPT plan's 5-hour and weekly windows in a Codex session's Details, the Codex twin of the Claude Usage block.
 *  Re-read when a turn lands (tokens move) and on a timer; nothing while the sign-in is an API key or Codex reported no windows. */
export function CodexUsage({ s }: { s: Pick<CodeSession, 'tokens' | 'turns' | 'live'> }) {
  const st = useLiveStatus(() => codexApi.status(), [s.turns, s.live, s.tokens?.output, s.tokens?.input])
  const windows = st?.auth === 'chatgpt' ? st.windows : undefined
  if (!windows?.length) return null
  return (
    <section className="dp-sec" aria-labelledby="dp-h-usage" data-testid="dp-usage">
      <div className="dp-head"><h3 id="dp-h-usage">{t('Usage')}</h3></div>
      <div className="dp-usage"><PlanBars windows={windows} detailed /></div>
    </section>
  )
}
