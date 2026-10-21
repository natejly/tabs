import type { Entry } from '@grokbot/protocol'
import { useEffect, useRef } from 'react'
import { peekOwnSend, takeOwnSend } from './ownSend'
import { speak, stopSpeaking } from './speaker'
import { cleanForSpeech, shouldSpeak } from './speech'
import { useVoiceSettings } from './voiceApi'

/**
 * Reads the Bot's reply aloud when the owner turned on "Read replies aloud", sent the prompt from this
 * window's composer, and the run has finished. History and routine/proactive output never speak.
 */
export function useSpeakReplies(agentId: string, entries: Entry[], loaded: boolean, busy: boolean): void {
  const [vs] = useVoiceSettings()
  const talk = !!vs?.talk
  const seen = useRef(new Set<string>())
  const ready = useRef(false)

  // Mark whatever is already on screen as heard, and stop speech when leaving this Bot.
  useEffect(() => {
    ready.current = false
    seen.current = new Set()
    return () => stopSpeaking()
  }, [agentId])
  useEffect(() => {
    if (!loaded || ready.current) return
    ready.current = true
    for (const e of entries) seen.current.add(e.entryId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, agentId])
  useEffect(() => { if (!talk) stopSpeaking() }, [talk])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') stopSpeaking() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!ready.current || busy || !vs) return
    let last: Entry | undefined
    for (const e of entries) if (e.body.kind === 'assistant_text' && !seen.current.has(e.entryId)) last = e
    for (const e of entries) seen.current.add(e.entryId)
    if (!last || last.body.kind !== 'assistant_text') return
    let initiator: 'user' | 'routine' | 'task' | 'heartbeat' = 'routine'
    for (const e of entries) if (e.seq < last.seq && e.body.kind === 'user_message') initiator = e.body.initiator
    const text = last.body.held ? '' : cleanForSpeech(last.body.text)
    const ev = { agentId, text, streaming: last.body.streaming, initiator, proactive: last.body.proactive, authorAgentId: last.authorAgentId }
    if (shouldSpeak(peekOwnSend(agentId), ev, agentId, talk)) {
      takeOwnSend(agentId)
      void speak(text, vs)
    }
  }, [entries, busy, vs, talk, agentId])
}
