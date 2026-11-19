export type MicStatus = 'granted' | 'denied' | 'not-determined' | 'restricted'
export interface MicHint { text: string; action?: 'open-settings' | 'ask' }

export function micHint(s: { dictation: { available: boolean; reason?: string }; mic: MicStatus }): MicHint | null {
  if (!s.dictation.available) {
    return { text: s.dictation.reason === 'no_key' ? 'Add an OpenAI key or set up local dictation in Settings > Voice' : "Dictation isn't available" }
  }
  switch (s.mic) {
    case 'denied': return { text: 'Microphone is off for Boathouse', action: 'open-settings' }
    case 'restricted': return { text: "Microphone is blocked by your Mac's settings" }
    case 'not-determined': return { text: 'Boathouse will ask your Mac for the microphone', action: 'ask' }
    default: return null
  }
}
