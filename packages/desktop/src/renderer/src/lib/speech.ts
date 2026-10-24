import { toSpeakable, type Initiator, type VoiceEngineChoice } from '@boathouse/protocol'

export const MAX_SPOKEN = 1200

export function cleanForSpeech(md: string): string {
  let s = toSpeakable(md)
  if (s.length > MAX_SPOKEN) {
    const head = s.slice(0, MAX_SPOKEN)
    const m = [...head.matchAll(/[.!?](?=\s|$)/g)].pop()
    const cut = m ? head.slice(0, m.index! + 1) : head.slice(0, head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : MAX_SPOKEN)
    s = `${cut} and more in the chat`
  }
  return s
}

/** A saved `engine: 'local'` (a Mac voice) is a manual pick. `engine: 'openai'` with no `tts` is the old default, so it follows the key. */
export function ttsChoice(s: { engine: 'local' | 'openai'; tts?: VoiceEngineChoice }): VoiceEngineChoice {
  if (s.tts) return s.tts
  return s.engine === 'local' ? 'local' : 'auto'
}

/** What to play. A pinned OpenAI engine with no key uses the Mac voice for this utterance; the saved choice stays OpenAI. */
export function pickEngine(s: { engine: 'local' | 'openai'; tts?: VoiceEngineChoice }, hasKey: boolean): 'local' | 'openai' {
  const choice = ttsChoice(s)
  const resolved = choice === 'auto' ? (hasKey ? 'openai' : 'local') : choice
  return resolved === 'openai' && !hasKey ? 'local' : resolved
}

export interface OwnSend { agentId: string; at: number }
/**
 * A finished assistant turn, built by the hook from the chat's entries: the final
 * `assistant_text` (streaming false) plus the initiator of the `user_message` that began the turn.
 */
export interface SpeakEvent {
  agentId: string
  text: string
  streaming: boolean
  initiator: Initiator
  proactive?: unknown
  /** Entry.authorAgentId: set for sub-agent output. */
  authorAgentId?: string
}

export function shouldSpeak(ownSend: OwnSend | null, e: SpeakEvent, viewedAgentId: string | null, talkOn: boolean): boolean {
  return talkOn && !!ownSend && !e.streaming && !!e.text.trim() &&
    ownSend.agentId === e.agentId && e.agentId === viewedAgentId &&
    e.initiator === 'user' && !e.proactive && !e.authorAgentId
}
