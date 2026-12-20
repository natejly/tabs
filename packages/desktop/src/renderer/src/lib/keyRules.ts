import type { KeyRule } from '@boathouse/protocol'
import { DEFAULT_CHORDS, EXTRA_CHORDS, chordOf, effective, whenOk } from '../../../shared/keybindings'
import { isTypingTarget } from './keynav'
import { emit } from './bus'

const SYNTH = '__keyRule'
const CODE: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash' }
/** The key press a default chord stands for, so a rebound key can be replayed as it: handlers keep reading their own chord, and the rules only translate. */
function initOf(chord: string, mac: boolean): KeyboardEventInit {
  const p = chord.split('+'), k = p[p.length - 1]!
  const mod = p[0] === 'Mod'
  return { key: k.length === 1 ? (p.includes('Shift') ? k.toUpperCase() : k.toLowerCase()) : k, code: CODE[k] ?? (/^[A-Z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : k),
    shiftKey: p.includes('Shift'), altKey: p.includes('Alt'), metaKey: mod && mac, ctrlKey: (mod && !mac) || p[0] === 'Ctrl', bubbles: true, cancelable: true }
}

const AREAS = ['.rail', '.cs-chat', '.stage']
const shown = (el: Element | null): el is HTMLElement => !!el && (el as HTMLElement).offsetParent !== null
/** F6 / Shift+F6: move focus to the next / previous area (sidebar, chat, tabs), wrapping. */
function cycleArea(dir: 1 | -1) {
  const vis = AREAS.filter((s) => shown(document.querySelector(s)))
  if (!vis.length) return
  const cur = vis.findIndex((s) => document.activeElement?.closest(s))
  const to = vis[(cur + dir + vis.length * 2) % vis.length]!
  if (to === '.cs-chat') return emit('focus-composer')
  const root = document.querySelector<HTMLElement>(to)!
  root.querySelector<HTMLElement>('[data-nav-item][aria-current], [data-nav-item], [role="tab"][aria-selected="true"], button, [href], input, [tabindex="0"]')?.focus()
}
/** Shift+F10: the context menu of the focused item, as a right click on it. */
function openMenu() {
  const el = document.activeElement as HTMLElement | null
  if (!el || el === document.body) return
  const r = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.bottom - 4 }))
}
const ACTIONS: Record<string, () => void> = { areanext: () => cycleArea(1), areaprev: () => cycleArea(-1), contextmenu: openMenu }

/** Capture-phase listener for the owner's keybinding rules (Settings > Keybindings): a rebound key replays as the command's default chord, the default of a rebound or unbound command goes quiet, and the extra keys (F6, Shift+F10) run here. Returns the remover. */
export function installKeyRules(rules: () => readonly KeyRule[], mac: boolean): () => void {
  const onKey = (e: KeyboardEvent) => {
    if ((e as unknown as Record<string, unknown>)[SYNTH]) return
    const k = chordOf(e, mac)
    if (!k) return
    const eff = effective(rules())
    const ctx = { typing: isTypingTarget(e.target), terminal: !!(e.target as Element | null)?.closest?.('.xterm'), editor: !!(e.target as Element | null)?.closest?.('.cm-editor, [data-md-editor]'), web: !!(e.target as Element | null)?.closest?.('.screen-frame'), modal: !!document.querySelector('[aria-modal="true"]:not(.fullview), [role="menu"]') }
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation() }
    const hit = Object.entries(eff).find(([id, b]) => b.key === k && (b.custom || id in EXTRA_CHORDS) && whenOk(b.when, ctx))
    if (hit) {
      const [id] = hit
      if (ACTIONS[id]) { if (!ctx.modal) { stop(); ACTIONS[id]!() } return }
      const def = DEFAULT_CHORDS[id]
      if (def && def !== k) { stop(); const ev = new KeyboardEvent('keydown', initOf(def, mac)); (ev as unknown as Record<string, unknown>)[SYNTH] = true; ;(e.target ?? document).dispatchEvent(ev) }
      return
    }
    // A default chord whose command moved or was unbound stays quiet, unless something else is bound to it now.
    const moved = Object.keys(DEFAULT_CHORDS).some((id) => DEFAULT_CHORDS[id] === k && !(id in EXTRA_CHORDS) && eff[id]?.key !== k)
    if (moved && !Object.values(eff).some((b) => b.key === k)) stop()
  }
  window.addEventListener('keydown', onKey, true)
  return () => window.removeEventListener('keydown', onKey, true)
}
