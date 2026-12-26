import type { Settings } from '@boathouse/protocol'
import { enterSends } from '../../../lib/composerPrefs'

/** What Enter does in a coding box: a newline, the owner's default send, or (⌘/Ctrl held on top of what sending needs) the opposite follow-up. */
export function enterAction(e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }, shortcut: Settings['sendShortcut'] | undefined, text: string): 'newline' | 'send' | 'opposite' {
  const mod = e.metaKey || e.ctrlKey
  const needsMod = !enterSends(shortcut, false, text)
  if (needsMod) return !mod ? 'newline' : e.shiftKey ? 'opposite' : 'send'
  if (e.shiftKey) return 'newline'
  return mod ? 'opposite' : 'send'
}

/** How a follow-up goes while a turn runs: `queue` waits for the turn's end, `steer` goes into it. */
export function followUp(setting: Settings['followUpDefault'] | undefined, opposite: boolean): 'queue' | 'steer' {
  const d = setting ?? 'steer'
  return opposite ? (d === 'steer' ? 'queue' : 'steer') : d
}
