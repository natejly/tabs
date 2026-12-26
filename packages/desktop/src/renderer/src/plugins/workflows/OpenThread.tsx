import { useApp } from '../../context'
import { openItem } from '../../lib/stage'
import { Button } from '../../ui'
import { openCode } from '../claude-code/sessions/openCode'
import { t } from '../../../../shared/i18n'

/** Opens an agent step's thread in a tab beside the run; it follows the thread while the step works. */
export function OpenThread({ threadId, agentId, name }: { threadId: string; agentId: string; name: string }) {
  const { navigate } = useApp()
  // A coding step's thread is a coding session (`cc:<id>`), with its own tab.
  const code = threadId.startsWith('cc:') ? threadId.slice(3) : ''
  const open = () => { navigate('chat'); setTimeout(() => code ? openCode({ id: code, title: name }, agentId, true) : openItem({ kind: 'wfstep', ref: threadId, botId: agentId, title: name }, { beside: true }), 60) }
  return <Button size="sm" variant="ghost" aria-label={t('Open the thread of {name}', { name })} onClick={open}>{t('Open thread')}</Button>
}
