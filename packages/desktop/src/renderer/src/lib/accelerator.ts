const NAMED: Record<string, string> = { ' ': 'Space', '\u00a0': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', '+': 'Plus', Enter: 'Return', Tab: 'Tab', Backspace: 'Backspace' }

/** Electron accelerator for a keydown, or null while only modifiers are held. */
export function acceleratorFrom(e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): string | null {
  if (['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) return null
  // Option changes e.key on a Mac ("Alt+Space" -> a nbsp), so prefer the physical key for letters and digits.
  const code = e.code ?? ''
  const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : NAMED[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key)
  const mods = [e.metaKey && 'Command', e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean)
  return [...mods, key].join('+')
}

/** "Command+Shift+K" shown with Mac symbols. */
export const prettyAccelerator = (a: string): string =>
  a.split('+').map((p) => ({ Command: '⌘', CommandOrControl: '⌘', Control: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧' } as Record<string, string>)[p] ?? p).join(' ')
