import { DEFAULT_MODEL } from '@boathouse/protocol'
import { api } from '../../api'
import { useProviders } from '../../components/ModelSelect'
import { useApp } from '../../context'
import { useLiveStatus } from '../../lib/useLiveStatus'
import { t } from '../../../../shared/i18n'

/** Under Main model, while it is the default and Claude Code is too old to know that model: which one Bots really run. Nothing otherwise. */
export function DefaultModelNote() {
  const { settings } = useApp()
  const { list } = useProviders() // read again with the pickers' list, so Refresh models clears the line
  const runs = useLiveStatus(api.claudePlan, [list])?.modelList?.defaultRuns
  if (!runs || settings.model !== DEFAULT_MODEL) return null
  return <p className="hint">{t('Bots run {model} until you update Claude Code.', { model: runs })}</p>
}
