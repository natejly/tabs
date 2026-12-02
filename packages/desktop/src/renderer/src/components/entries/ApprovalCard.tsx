import type { EntryBody } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { useInlineAsks } from '../../lib/inlineAsks'
import { loadWidgets, reviews, widgetsReady } from '../../widgets/registry'
import { ApprovalCardView } from './ApprovalCardView'
import './approval-fidelity.css'

/** Same outer box and height as the card, so the transcript does not jump when the card loads. Heights are the measured collapsed pending card and the resolved one-liner (gallery). */
export const ApprovalPlaceholder = ({ resolved }: { resolved?: boolean }) => <div className={`approval${resolved ? ' resolved' : ''}`} style={{ boxSizing: 'border-box', height: resolved ? RESOLVED_H : PENDING_H }} aria-busy="true" />
// ponytail: matches the gallery fixture's card; a real card's height varies with its fields, so a little jump can remain.
const PENDING_H = 277, RESOLVED_H = 24

/** Reads Dev mode and the Bots from the app; the view itself takes them as props so it renders (and tests) without the provider. */
export function ApprovalCard({ approval, agentId, fullPreview }: { approval: Extract<EntryBody, { kind: 'approval' }>; agentId?: string; fullPreview?: boolean }) {
  const { devMode, agents } = useApp()
  const [on, setOn] = useState(widgetsReady())
  useEffect(() => { let dead = false; void loadWidgets().then(() => { if (!dead) setOn(true) }); return () => { dead = true } }, [])
  const inline = useInlineAsks()
  // A card the owner answered is done: it leaves the chat (Dev mode keeps the one-line record). Auto decisions, expiries and skips still show their line.
  if (!fullPreview && !devMode && approval.decidedBy === 'user' && (approval.status === 'approved' || approval.status === 'denied')) return null
  // A tab in front already shows this ask with its buttons: the chat keeps one quiet line, not a second copy (the first answer wins either way).
  if (!fullPreview && approval.status === 'pending' && inline.has(approval.approvalId)) return <p className="approval-elsewhere" role="status" data-testid="approval-elsewhere">Waiting for your answer in the open session tab: {(approval.title || '').split('\n')[0]}</p>
  if (!on) return <ApprovalPlaceholder resolved={approval.status !== 'pending'} />
  return <ApprovalCardView key={approval.approvalId} approval={approval} dev={devMode} agents={agents} reviews={reviews} agentId={agentId} fullPreview={fullPreview} />
}
