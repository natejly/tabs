import type { ChatRule } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { t } from '../../../shared/i18n'

/** What the owner chose to always approve in this chat; each can be taken back. `approved` (count of approved cards) re-fetches after a new choice. */
export function ChatRulesChips({ agentId, approved }: { agentId: string; approved: number }) {
  const [rules, setRules] = useState<ChatRule[]>([])
  const load = useCallback(() => void api.chatRules(agentId).then(setRules, () => setRules([])), [agentId])
  useEffect(load, [load, approved])
  if (!rules.length) return null
  return (
    <div className="chip-row chat-rules" data-chat-dock>
      <span className="muted">{t('Auto-approving:')}</span>
      {rules.map((r) => <button key={r.id} className="chip" aria-label={`Stop auto-approving ${r.label}`} onClick={() => void api.revokeChatRule(agentId, r.id).then(load, load)}>{r.label} ×</button>)}
    </div>
  )
}
