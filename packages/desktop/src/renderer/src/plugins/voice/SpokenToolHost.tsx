import { useRef } from 'react'
import { play } from '../../lib/readAloud'
import { talkActive } from './TalkHost'
import { useApp } from '../../context'
import { useEvents } from '../../useEvents'
import { useStreamActive } from '../../components/KeepAlive'

/** A Bot's voice_speak outside a call (the owner typed "read that out loud"): the words are read through the read aloud player. During a call the call says them. */
export function SpokenToolHost() {
  const { selected } = useApp()
  const mounted = useRef(Date.now())
  const done = useRef(new Set<string>())
  useEvents({
    enabled: useStreamActive(),
    agentId: selected?.id,
    onMessage: (m) => {
      if (m.channel !== 'entry' || talkActive()) return
      const e = m.data, b = e.body
      if (b.kind !== 'tool_call' || b.name !== 'voice_speak' || b.status !== 'done' || e.authorAgentId) return
      if (e.createdAt < mounted.current || done.current.has(e.entryId)) return // a replay of an older card stays silent
      done.current.add(e.entryId)
      const text = String((b.input as { text?: unknown } | null)?.text ?? '').trim()
      if (text) play(`spoken-${e.entryId}`, { text })
    },
  }, [selected?.id])
  return null
}
