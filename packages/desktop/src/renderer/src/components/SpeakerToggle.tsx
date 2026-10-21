import { useSyncExternalStore } from 'react'
import { isSpeaking, stopSpeaking, subscribeSpeaking } from '../lib/speaker'
import { useVoiceSettings } from '../lib/voiceApi'
import { Tip } from '../ui'
import { Icon } from './icons'

/** Read-replies-aloud switch. While audio plays the icon animates, and a click stops the speech. */
export function SpeakerToggle() {
  const [vs, update] = useVoiceSettings()
  const speaking = useSyncExternalStore(subscribeSpeaking, isSpeaking)
  const on = !!vs?.talk
  return (
    <Tip label={speaking ? 'Stop speaking' : on ? 'Reading replies aloud (click to turn off)' : 'Read replies aloud'} side="top">
      <button type="button" className={`btn ghost icon speaker${on ? ' on' : ''}${speaking ? ' speaking' : ''}`} aria-label="Read replies aloud" aria-pressed={on}
        disabled={!vs} onClick={() => (speaking ? stopSpeaking() : void update({ talk: !on }))}>
        <Icon name="speaker" />
      </button>
    </Tip>
  )
}
