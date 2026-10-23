import type { EntryBody } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { loadWidgets, reviews, widgetsReady } from '../../widgets/registry'
import { ApprovalCardView } from './ApprovalCardView'

/** Reads Tweaker mode and the Bots from the app; the view itself takes them as props so it renders (and tests) without the provider. */
export function ApprovalCard({ approval, agentId }: { approval: Extract<EntryBody, { kind: 'approval' }>; agentId?: string }) {
  const { advancedMode, agents } = useApp()
  const [on, setOn] = useState(widgetsReady())
  useEffect(() => { let dead = false; void loadWidgets().then(() => { if (!dead) setOn(true) }); return () => { dead = true } }, [])
  if (!on) return null
  return <ApprovalCardView approval={approval} tweaker={advancedMode} agents={agents} reviews={reviews} agentId={agentId} />
}
