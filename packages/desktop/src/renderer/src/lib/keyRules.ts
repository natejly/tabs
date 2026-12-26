import type { KeyRule } from '@boathouse/protocol'
import { DEFAULT_CHORDS, EXTRA_CHORDS, SCRIPT_COMMAND, chordOf, effective, whenOk } from '../../../shared/keybindings'
import { isCodeCommand } from '../../../shared/codeChords'
import { isTypingTarget } from './keynav'
import { emit } from './bus'
import { undoLast } from './undoStack'
import { goNext } from './needsNext'
import { showToast } from './toast'
import { t } from '../../../shared/i18n'

const SYNTH = '__keyRule'
const CODE: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash' }
/** The key press a default chord stands for, so a rebound key can be replayed as it: handlers keep reading their own chord, and the rules only translate. */
function initOf(chord: string, mac: boolean): KeyboardEventInit {
  const p = chord.split('+'), k = p[p.length - 1]!
  const mod = p.includes('Mod')
  return { key: k.length === 1 ? (p.includes('Shift') ? k.toUpperCase() : k.toLowerCase()) : k, code: CODE[k] ?? (/^[A-Z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : k),
    shiftKey: p.includes('Shift'), altKey: p.includes('Alt'), metaKey: mod && mac, ctrlKey: (mod && !mac) || p[0] === 'Ctrl', bubbles: true, cancelable: true }
}

const shown = (el: Element | null): el is HTMLElement => !!el && (el as HTMLElement).offsetParent !== null && !el.closest('[inert]')
/** The sidebar, the chat, then each pane on the Stage, each followed by the side panels it marks `data-area`. */
function areas(): HTMLElement[] {
  const panes = [...document.querySelectorAll<HTMLElement>('.stage .stage-item:not(.kept)')].filter(shown).sort((a, b) => Number(a.dataset.slot ?? 0) - Number(b.dataset.slot ?? 0))
  const stage = document.querySelector<HTMLElement>('.stage')
  return [document.querySelector<HTMLElement>('.rail'), document.querySelector<HTMLElement>('.cs-chat'), ...(panes.length ? panes.flatMap((p) => [p, ...p.querySelectorAll<HTMLElement>('[data-area]')]) : [stage])].filter(shown)
}
/** What takes the keyboard in an area, best first: a marked field, a message box or terminal, the page, then its first control. */
const AREA_FOCUS = ['[data-area-focus]', 'textarea:not(:disabled)', 'webview', '[data-nav-item][aria-current]', '[data-nav-item]', '[role="tab"][aria-selected="true"]', 'button:not(:disabled):not(.pane-x), [href], input, [tabindex="0"]']
/** F6 / Shift+F6: move focus to the next / previous area, wrapping. */
function cycleArea(dir: 1 | -1) {
  const vis = areas()
  if (!vis.length) return
  let cur = -1
  vis.forEach((a, i) => { if (a.contains(document.activeElement)) cur = i }) // a side panel sits inside its pane: the innermost wins
  const root = vis[(cur < 0 ? (dir > 0 ? 0 : vis.length - 1) : (cur + dir + vis.length) % vis.length)]!
  if (root.matches('.cs-chat')) return emit('focus-composer')
  for (const q of AREA_FOCUS) {
    const el = [...root.querySelectorAll<HTMLElement>(q)].find(shown)
    if (el) return el.focus()
  }
  root.focus()
}
/** Shift+F10: the context menu of the focused item, as a right click on it. */
function openMenu() {
  const el = document.activeElement as HTMLElement | null
  if (!el || el === document.body) return
  const r = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.bottom - 4 }))
}
/** F2: rename the focused sidebar item (the Sidebar listens); false when focus is not on one. */
function renameFocused(): boolean {
  const id = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.rail [data-id]')?.dataset.id
  if (!id) return false
  emit('rename-item', id)
  return true
}
/** Send the message in the box (the Composer listens), then go to the next Bot, as Alt+Down does. */
function sendNext(mac: boolean) {
  emit('send-next')
  setTimeout(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', altKey: true, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true })), 0)
}
/** Quote the selection of a reply into the session's message box (the transcript's selection bar listens); false when nothing is selected, so the key reaches the page. */
/** The open coding transcript steps to the previous or next owner message (T3's thread.previousTurn / nextTurn); a key nobody answered passes through. */
function stepTurns(dir: -1 | 1): boolean {
  const d = { dir, done: false }
  emit('code:step-turn', d)
  return d.done
}
/** A project action's key: the coding session in front takes it; with none, the key passes through. */
function runAction(actionId: string): boolean {
  const d = { actionId, done: false }
  emit('code:run-action', d)
  return d.done
}
function citeSelection(): boolean {
  const d = { done: false }
  emit('cite-selection', d)
  return d.done
}
/** Replay Opt+Up / Opt+Down on the focused element: KeyNav steps the open thread's messages (so a rebound key gets the same typing checks as the default). */
function turn(dir: 'ArrowUp' | 'ArrowDown') {
  const ev = new KeyboardEvent('keydown', { key: dir, code: dir, altKey: true, bubbles: true, cancelable: true })
  ;(ev as unknown as Record<string, unknown>)[SYNTH] = true // keyRules ignores it: no loop
  ;(document.activeElement ?? document.body).dispatchEvent(ev)
}
const actions = (mac: boolean): Record<string, () => boolean | void> => ({ areanext: () => cycleArea(1), areaprev: () => cycleArea(-1), contextmenu: openMenu, rename: renameFocused, sendnext: () => sendNext(mac), citeselection: citeSelection, neednext: () => { void goNext().then((found) => { if (!found) showToast(t('Nothing needs you'), { ms: 3000 }) }) }, previousturn: () => stepTurns(-1), nextturn: () => stepTurns(1), undo: () => undoLast(), recentnext: () => emit('recent-switch', 1), recentprev: () => emit('recent-switch', -1), sendqueued: () => emit('code-send-queued'), turnprev: () => turn('ArrowUp'), turnnext: () => turn('ArrowDown') })

/** Capture-phase listener for the owner's keybinding rules (Settings > Keybindings): a rebound key replays as the command's default chord, the default of a rebound or unbound command goes quiet, and the extra keys (F6, Shift+F10) run here. Returns the remover. */
export function installKeyRules(rules: () => readonly KeyRule[], mac: boolean): () => void {
  const onKey = (e: KeyboardEvent) => {
    if ((e as unknown as Record<string, unknown>)[SYNTH]) return
    const k = chordOf(e, mac)
    if (!k) return
    const eff = effective(rules())
    const at = (e.target as Element | null)?.closest?.bind(e.target) as ((s: string) => Element | null) | undefined
    const ctx = { typing: isTypingTarget(e.target), terminal: !!at?.('.xterm'), editor: !!at?.('.cm-editor, [data-md-editor]'), web: !!at?.('.screen-frame, webview'), modal: !!document.querySelector('[aria-modal="true"]:not(.fullview), [role="menu"]'),
      composer: !!at?.('textarea[aria-label="Message"]'), sidebar: !!at?.('.rail'), chat: !!at?.('.cs-chat'), stage: !!at?.('.stage') }
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation() }
    const hit = Object.entries(eff).find(([id, b]) => b.key === k && (b.custom || id in EXTRA_CHORDS) && !isCodeCommand(id) && whenOk(b.when, ctx))
    if (hit) {
      const [id] = hit
      const script = SCRIPT_COMMAND.exec(id)?.[1]
      const act = script ? () => runAction(script) : actions(mac)[id]
      if (act) { if (!ctx.modal && act() !== false) stop(); return }
      const def = DEFAULT_CHORDS[id]
      if (def && def !== k) { stop(); const ev = new KeyboardEvent('keydown', initOf(def, mac)); (ev as unknown as Record<string, unknown>)[SYNTH] = true; ;(e.target ?? document).dispatchEvent(ev) }
      return
    }
    // A default chord whose command moved or was unbound stays quiet, unless something else is bound to it now.
    const moved = Object.keys(DEFAULT_CHORDS).some((id) => DEFAULT_CHORDS[id] === k && !(id in EXTRA_CHORDS) && !isCodeCommand(id) && eff[id]?.key !== k)
    if (moved && !Object.entries(eff).some(([id, b]) => b.key === k && !isCodeCommand(id))) stop()
  }
  window.addEventListener('keydown', onKey, true)
  return () => window.removeEventListener('keydown', onKey, true)
}
