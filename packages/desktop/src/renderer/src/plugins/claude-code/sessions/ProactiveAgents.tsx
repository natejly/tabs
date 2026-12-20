import { useEffect, useRef } from 'react'
import type { CodeSession } from '@boathouse/protocol'
import { codeviewSession } from '../../../lib/codeNote'
import { currentItem, stageGet } from '../../../lib/stage'
import { openSubagentTab } from '../tab/subagentTabLogic'
import { proactiveOn } from './proactive'

/** Headless, in a coding tab: with "open panels proactively" on, a subagent that starts opens its timeline in the background (never steals focus), unless the owner is looking at a panel of this session. The ones already running when the tab opened stay closed. */
export function ProactiveAgents({ s, agents }: { s: Pick<CodeSession, 'id' | 'agentId' | 'title'>; agents: { id: string; label: string }[] }) {
  const seen = useRef<Set<string> | null>(null)
  const mounted = useRef(Date.now())
  useEffect(() => {
    const first = seen.current === null
    const known = (seen.current ??= new Set())
    const fresh = agents.filter((a) => !known.has(a.id))
    for (const a of agents) known.add(a.id)
    if (first || !fresh.length || Date.now() - mounted.current < 3000) return // the first 3 s are the transcript loading, not subagents starting
    void proactiveOn().then((on) => {
      const c = currentItem(stageGet())
      if (on && !(c?.kind === 'codeview' && codeviewSession(c.ref) === s.id)) for (const a of fresh) openSubagentTab(s, a, false)
    })
  }, [agents, s])
  return null
}
