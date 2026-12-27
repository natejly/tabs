import type { EntryBody } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../../context'
import { useInlineAsks, wasAnswered } from '../../lib/inlineAsks'
import { loadWidgets, reviews, widgetsReady } from '../../widgets/registry'
import { ApprovalCardView } from './ApprovalCardView'
import { t } from '../../../../shared/i18n'
import './approval-fidelity.css'

/** Same outer box and height as the card, so the transcript does not jump when the card loads. Heights are the measured collapsed pending card and the resolved one-liner (gallery). */
export const ApprovalPlaceholder = ({ resolved }: { resolved?: boolean }) => <div className={`approval${resolved ? ' resolved' : ''}`} style={{ boxSizing: 'border-box', height: resolved ? RESOLVED_H : PENDING_H }} aria-busy="true" />
// ponytail: matches the gallery fixture's card; a real card's height varies with its fields, so a little jump can remain.
const PENDING_H = 277, RESOLVED_H = 24

/** Reads Dev mode and the Bots from the app; the view itself takes them as props so it renders (and tests) without the provider. `leaving`: just answered, the row is folding away (lib/leavingCards.ts). */
export function ApprovalCard({ approval, agentId, fullPreview, leaving }: { approval: Extract<EntryBody, { kind: 'approval' }>; agentId?: string; fullPreview?: boolean; leaving?: boolean }) {
  const { devMode, agents } = useApp()
  const [on, setOn] = useState(widgetsReady())
  useEffect(() => { let dead = false; void loadWidgets().then(() => { if (!dead) setOn(true) }); return () => { dead = true } }, [])
  const inline = useInlineAsks()
  // A tab in front already shows this ask with its buttons: the chat keeps one quiet line, not a second copy (the first answer wins either way).
  const waits = !fullPreview && approval.status === 'pending'
  const answered = waits && (leaving || wasAnswered(approval.approvalId))
  // Answered, it stays what was on screen until it is gone: the tab letting go of the ask (or the widgets loading) must not turn the line into a card that asks again.
  const drawn = useRef<'line' | 'card' | 'loading' | null>(null)
  if (!answered) drawn.current = waits && inline.has(approval.approvalId) ? 'line' : on ? 'card' : 'loading'
  if (!drawn.current) return null // answered before this chat ever showed it
  if (drawn.current === 'line') return <p className="approval-elsewhere" role="status" data-testid="approval-elsewhere">{t('Waiting for your answer in the open session tab: {v0}', { v0: (approval.title || '').split('\n')[0] })}</p>
  if (drawn.current === 'loading') return <ApprovalPlaceholder resolved={approval.status !== 'pending'} />
  return <ApprovalCardView key={approval.approvalId} approval={approval} dev={devMode} agents={agents} reviews={reviews} agentId={agentId} fullPreview={fullPreview} answered={answered} />
}
