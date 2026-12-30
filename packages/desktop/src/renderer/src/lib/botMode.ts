import { ACT_ON_OWN_CONFIRMATION_COPY, chatStep, needsActConfirmation } from '@tabs/protocol'
import { t } from '../../../shared/i18n'
import { api } from '../api'
import { useApp } from '../context'
import { askConfirm } from '../ui'
import { modeOf, modePatch, SKIP_CONFIRM_COPY, updateAgentOptimistic, type ComposerMode } from './composerMode'

/** A chat's permission mode and the one way to change it, with the questions a looser mode asks first. Shared by the message box and the controls card. */
export function useBotMode(agentId: string): { mode: ComposerMode; set(m: ComposerMode): Promise<void> } {
  const { agents, settings, patchAgent, refreshAgents } = useApp()
  const me = agents.find((a) => a.id === agentId)
  const mode = modeOf(me, settings.autonomy)
  const set = async (m: ComposerMode) => {
    if (m === mode) return
    if (m === 'skip' && !await askConfirm({ title: t('Skip permissions?'), body: SKIP_CONFIRM_COPY, confirmLabel: t('Skip permissions'), danger: true })) return
    if (m !== 'skip' && needsActConfirmation(mode === 'skip' ? 'act' : chatStep(me, settings.autonomy), m) && !await askConfirm({ title: t('Act on its own?'), body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: t('Turn on') })) return
    await updateAgentOptimistic(me, agentId, modePatch(m), { patchAgent, update: api.updateAgent, refresh: refreshAgents })
  }
  return { mode, set }
}
