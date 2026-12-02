import type { Entry } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { keyDriven, motionMs, reduceMotion } from './motion'
import { isSettledCard } from './visibility'

/**
 * Entry ids of cards that were just answered while on screen: they stay mounted for one collapse-out (`.entry-leave`), then the feed drops them.
 * A card already settled when the chat loads was never seen pending, so it is simply absent. Keyboard-driven and reduced-motion changes skip the animation.
 */
export function useLeavingCards(entries: Entry[], dev: boolean, chatKey: string): ReadonlySet<string> {
  const seen = useRef(new Set<string>()) // cards on screen and still waiting
  const leaving = useRef(new Map<string, boolean>()) // id -> its timer is set
  const key = useRef(chatKey)
  const [, bump] = useState(0)
  if (key.current !== chatKey) { key.current = chatKey; seen.current.clear(); leaving.current.clear() }
  const animate = !reduceMotion() && !keyDriven()
  for (const e of entries) {
    if (isSettledCard(e.body, dev)) {
      if (seen.current.delete(e.entryId) && animate && !leaving.current.has(e.entryId)) leaving.current.set(e.entryId, false)
    } else if (e.body.kind === 'approval' || e.body.kind === 'widget' || e.body.kind === 'suggestion' || e.body.kind === 'outbox') seen.current.add(e.entryId)
  }
  const ids = [...leaving.current.keys()].join()
  useEffect(() => {
    for (const [id, set] of leaving.current) {
      if (set) continue
      leaving.current.set(id, true)
      setTimeout(() => { leaving.current.delete(id); bump((n) => n + 1) }, motionMs('--dur-reveal', 240))
    }
  }, [ids])
  return useMemo(() => new Set(ids ? ids.split(',') : []), [ids])
}
