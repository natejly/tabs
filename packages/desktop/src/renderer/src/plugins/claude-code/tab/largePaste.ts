import { pasteBecomesFile } from '../../../lib/composerPrefs'

/** The text-file attachment a long paste turns into, or null for a paste that goes into the box. `inline`: ⌘/Ctrl+Shift+V. */
export function pastedTextFile(pasted: string, current: string, inline: boolean, settingOn: boolean, now = new Date()): File | null {
  if (inline || !pasteBecomesFile(pasted, current, settingOn)) return null
  return new File([pasted], `pasted-text-${now.toISOString().slice(11, 19).replace(/:/g, '')}.txt`, { type: 'text/plain' })
}
