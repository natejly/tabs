import { useCallback, useEffect, useState } from 'react'
import { api, errText, type BotBackendInfo, type BrowserBackend } from '../../api'
import { useApp } from '../../context'
import { Select, type SelectOption } from '../../ui'
import { t } from '../../../../shared/i18n'

export const BACKEND_OPTIONS: SelectOption[] = [
  { value: 'auto', get label() { return t('Automatic') } },
  { value: 'app', get label() { return t('This computer\'s app (watch and take over)') } },
  { value: 'cloud', get label() { return t('The server (cloud): keeps going when your laptop is closed') } },
]
const DEFAULT = 'default'

/** "Where it runs" for one Bot: its own pick over the Settings default. The cloud browser still shows live in the Browser tab and can be taken over from here. */
export function BotBackendPick({ agentId }: { agentId: string }) {
  const { toast } = useApp()
  const [info, setInfo] = useState<BotBackendInfo | null>(null)
  const load = useCallback(() => { api.botBackend(agentId).then(setInfo).catch(() => setInfo(null)) }, [agentId])
  useEffect(() => { setInfo(null); load() }, [load])
  if (!info) return null
  const label = BACKEND_OPTIONS.find((o) => o.value === info.global)?.label ?? 'Automatic'
  const options: SelectOption[] = [{ value: DEFAULT, label: `Use the Settings default (${label})` }, ...BACKEND_OPTIONS]
  const change = (v: string) => {
    api.setBotBackend(agentId, v === DEFAULT ? null : (v as BrowserBackend)).then((r) => { toast(r.restarted ? 'The browser restarts where you chose' : 'Saved. It applies the next time this Bot opens its browser'); load() }).catch((e) => toast(errText(e)))
  }
  return (
    <div className="bset-block" data-testid="bot-backend">
      <h3 className="pane-title">{t('Where the browser runs')}</h3>
      <Select label={t('Where this Bot\'s browser runs')} value={info.backend ?? DEFAULT} options={options} onChange={change} />
      {info.effective === 'app' && !info.appConnected && <p className="hint">{t('No app is connected, so this Bot cannot browse until one is.')}</p>}
    </div>
  )
}
