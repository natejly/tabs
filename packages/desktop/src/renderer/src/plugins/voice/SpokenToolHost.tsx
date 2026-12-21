import type { Entry } from '@boathouse/protocol'
import { useEffect, useRef } from 'react'
import { play } from '../../lib/readAloud'
import { on } from '../../lib/bus'
import { talkActive } from './TalkHost'
import { useApp } from '../../context'
import { spokenText } from './spoken'

/** A Bot's voice_speak outside a call (the owner typed "read that out loud"): the words are read through the read aloud player. During a call the call says them.
 *  It holds no stream of its own (a permanent second one would use up a browser connection): it hears the window's global stream through the bus. */
export function SpokenToolHost() {
  const { selected } = useApp()
  const mounted = useRef(Date.now())
  const done = useRef(new Set<string>())
  useEffect(() => on('entry', (d) => {
    if (talkActive()) return
    const e = d as Entry
    const text = spokenText(e, selected?.id, mounted.current, done.current)
    if (text) play(`spoken-${e.entryId}`, { text })
  }), [selected?.id])
  return null
}
