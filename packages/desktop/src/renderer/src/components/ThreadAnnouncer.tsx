import type { Entry } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { nextAnnouncement, publishThreadStatus, snapshotOf, type SrLevel, type SrMemory, type SrStatus } from '../lib/screenReader'

/** The open chat's polite live region (Settings > Chat > Screen reader). The transcript itself stays silent, so "Status only" is really only status. No role="status": Orca drops those updates in Chromium. */
export function ThreadAnnouncer({ chatKey, agentId, entries, busy, waiting, level, active }: { chatKey: string; agentId: string; entries: readonly Entry[]; busy: boolean; waiting: boolean; level: SrLevel; active: boolean }) {
  const [text, setText] = useState('')
  const memory = useRef<{ key: string; level: SrLevel; m: SrMemory } | null>(null)
  const flip = useRef(false)
  const status: SrStatus = waiting ? 'approval' : busy ? 'working' : 'idle'
  useEffect(() => {
    if (!active) { memory.current = null; publishThreadStatus(agentId, null); return }
    publishThreadStatus(agentId, status)
    const prev = memory.current?.key === chatKey && memory.current.level === level ? memory.current.m : null // another chat or a new level starts from what is already there
    const next = nextAnnouncement(prev, snapshotOf(entries, status), level)
    memory.current = { key: chatKey, level, m: next.memory }
    if (next.text) { flip.current = !flip.current; setText(next.text + (flip.current ? '\u200b' : '')) } // a changed string, so the same words twice are read twice
  }, [chatKey, agentId, entries, status, level, active])
  useEffect(() => () => publishThreadStatus(agentId, null), [agentId])
  return <div aria-live="polite" className="sr-only" data-testid="thread-announcer">{text}</div>
}
