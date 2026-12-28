import type { EntryBody } from '@tabs/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { useInlineAsks } from '../../lib/inlineAsks'
import { loadWidgets, reviews, widgetsReady } from '../../widgets/registry'
import { ApprovalCardView } from './ApprovalCardView'
import { t } from '../../../../shared/i18n'
import './approval-fidelity.css'

/** Same outer box and height as the card, so the transcript does not jump when the card loads. Heights are the measured collapsed pending card and the resolved one-liner (gallery). */
export const ApprovalPlaceholder = ({ resolved }: { resolved?: boolean }) => <div className={`approval${resolved ? ' resolved' : ''}`} style={{ boxSizing: 'border-box', height: resolved ? RESOLVED_H : PENDING_H }} aria-busy="true" />
// ponytail: matches the gallery fixture's card; a real card's height varies with its fields, so a little jump can remain.
const PENDING_H = 277, RESOLVED_H = 24

/** Reads Dev mode and the Bots from the app; the view itself takes them as props so it renders (and tests) without the provider. */
export function ApprovalCard({ approval, agentId, fullPreview }: { approval: Extract<EntryBody, { kind: 'approval' }>; agentId?: string; fullPreview?: boolean }) {
  const { devMode, agents, setEditor } = useApp()
  const [on, setOn] = useState(widgetsReady())
  useEffect(() => { let dead = false; void loadWidgets().then(() => { if (!dead) setOn(true) }); return () => { dead = true } }, [])
  const inline = useInlineAsks()
  // A tab in front already shows this ask with its buttons: the chat keeps one quiet line, not a second copy (the first answer wins either way).
  if (!fullPreview && approval.status === 'pending' && inline.has(approval.approvalId)) return <p className="approval-elsewhere" role="status" data-testid="approval-elsewhere">{t('Waiting for your answer in the open session tab: {v0}', { v0: (approval.title || '').split('\n')[0] })}</p>
  const bot = agents.find((a) => a.id === agentId && a.kind === 'bot')
  // An ask that opens its own tab (a coding session's) is decided by that tab's permissions, not the Bot's.
  const onPermissions = bot && !fullPreview && !approval.open ? () => setEditor({ agent: bot, tab: 'permissions' }) : undefined
  if (!on) return <ApprovalPlaceholder resolved={approval.status !== 'pending'} />
  return <ApprovalCardView key={approval.approvalId} approval={approval} dev={devMode} agents={agents} reviews={reviews} agentId={agentId} fullPreview={fullPreview} onPermissions={onPermissions} />
}
