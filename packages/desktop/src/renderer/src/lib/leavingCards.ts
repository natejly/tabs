import type { Entry, EntryBody } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { keyDriven, motionMs, reduceMotion } from './motion'
import { isSettledCard } from './visibility'

/** Entries that wait for the owner as a card, and fold away once answered. */
export const isWaitingCard = (b: EntryBody): boolean => b.kind === 'approval' || b.kind === 'widget' || b.kind === 'suggestion' || b.kind === 'outbox'

/**
 * Cards that were just answered while on screen: they stay mounted for one collapse-out (`.entry-leave`), then the feed drops them.
 * Each comes with its last waiting body, so the card that folds is the one the owner answered, not its one-line result.
 * A card already settled when the chat loads was never seen pending, so it is simply absent. Keyboard-driven and reduced-motion changes skip the animation.
 */
export function useLeavingCards(entries: Entry[], dev: boolean, chatKey: string): ReadonlyMap<string, EntryBody> {
  const seen = useRef(new Map<string, EntryBody>()) // cards on screen and still waiting
  const leaving = useRef(new Map<string, { body: EntryBody; timed: boolean }>())
  const key = useRef(chatKey)
  const [, bump] = useState(0)
  if (key.current !== chatKey) { key.current = chatKey; seen.current.clear(); leaving.current.clear() }
  const animate = !reduceMotion() && !keyDriven()
  for (const e of entries) {
    if (isSettledCard(e.body, dev)) {
      const body = seen.current.get(e.entryId)
      if (body && animate && !leaving.current.has(e.entryId)) leaving.current.set(e.entryId, { body, timed: false })
      seen.current.delete(e.entryId)
    } else if (isWaitingCard(e.body)) seen.current.set(e.entryId, e.body)
  }
  const ids = [...leaving.current.keys()].join()
  useEffect(() => {
    for (const [id, l] of leaving.current) {
      if (l.timed) continue
      l.timed = true
      setTimeout(() => { leaving.current.delete(id); bump((n) => n + 1) }, motionMs('--dur-enter', 200))
    }
  }, [ids])
  return useMemo(() => new Map([...leaving.current].map(([id, l]) => [id, l.body])), [ids]) // eslint-disable-line react-hooks/exhaustive-deps
}
