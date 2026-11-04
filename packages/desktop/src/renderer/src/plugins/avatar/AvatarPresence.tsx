import type { Entry } from '@boathouse/protocol'
import { useEffect, useReducer, useRef, useState } from 'react'
import { useApp } from '../../context'
import { botNeedsYou } from '../../lib/inbox'
import { usePanel } from '../../lib/talk/panel'
import { Ava } from './Ava'
import { avatarMood } from './mood'
import { useAvatarPref } from './prefs'

/** Chat-pane presence. Off: nothing mounts, so no timers. */
export function AvatarPresence({ agentId, entries = [] }: { agentId: string; entries?: Entry[] }) {
  return useAvatarPref() ? <Live key={agentId} agentId={agentId} entries={entries} /> : null
}

function Live({ agentId, entries }: { agentId: string; entries: Entry[] }) {
  const { agents, inbox } = useApp()
  const agent = agents.find((a) => a.id === agentId)
  const p = usePanel()
  const status = agent?.status ?? 'idle'
  const prev = useRef(status)
  const [finishedAt, setFinishedAt] = useState<number>()
  useEffect(() => { if (prev.current !== 'idle' && status === 'idle') setFinishedAt(Date.now()); prev.current = status }, [status])
  const voice = p.active && p.agentId === agentId ? p.phase : null
  const needsApproval = !!agent && (botNeedsYou(agent, inbox) || entries.some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
  const { mood, until } = avatarMood({ status, needsApproval, voice, entries, finishedAt, now: Date.now() })
  const [, tick] = useReducer((n: number) => n + 1, 0)
  // The one timer: wake when a time window ends (no polling).
  useEffect(() => {
    if (until === undefined) return
    const t = setTimeout(tick, Math.max(0, until - Date.now()))
    return () => clearTimeout(t)
  }, [until])
  if (!agent) return null
  return <div className="ava-wrap"><Ava agent={agent} mood={mood} talk={voice === 'speaking' && mood === 'speaking'} /></div>
}
