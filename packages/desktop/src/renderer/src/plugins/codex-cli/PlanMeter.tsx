import { useLiveStatus } from '../../lib/useLiveStatus'
import { PlanBars } from '../../components/PlanBars'
import '../../components/planbars.css'
import { codexApi } from './api'
import { t } from '../../../../shared/i18n'

/** ChatGPT plan usage bars (from the Codex CLI's account limits) for the model picker's ChatGPT route. Fails soft: no status, no bars. */
export function PlanMeter() {
  const st = useLiveStatus(() => codexApi.status(), [])
  return <PlanBars title={t('ChatGPT plan')} windows={st?.auth === 'chatgpt' ? st.windows : undefined} />
}
