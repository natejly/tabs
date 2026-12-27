import type { Command } from './grammar.js'

/** Input for the Bot computer's `computer` tool (plugins/computer/tool.ts): every command acts through it, so its approvals, password guard and audit apply. */
export type ComputerInput = Record<string, unknown> & { action: string }

/** Screen agent key names (and what models write) as xdotool key names. Unlisted single letters and digits pass as they are. */
const KEYS: Record<string, string> = {
  return: 'Return', enter: 'Return', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: 'space', backspace: 'BackSpace', delete: 'Delete', del: 'Delete', insert: 'Insert',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'Page_Up', page_up: 'Page_Up', pgup: 'Page_Up', pagedown: 'Page_Down', page_down: 'Page_Down', pgdn: 'Page_Down',
  cmd: 'super', command: 'super', win: 'super', super: 'super', meta: 'super', ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', opt: 'alt', shift: 'shift',
  capslock: 'Caps_Lock', plus: 'plus', minus: 'minus', '-': 'minus', '=': 'equal', '.': 'period', ',': 'comma', '/': 'slash', '\\': 'backslash', ';': 'semicolon', "'": 'apostrophe', '[': 'bracketleft', ']': 'bracketright', '`': 'grave',
}
const MODIFIERS = new Set(['ctrl', 'alt', 'shift', 'super'])

/** One key as xdotool names it, or undefined when it is not a key we know. */
export function keyName(k: string): string | undefined {
  const low = k.toLowerCase()
  if (KEYS[low]) return KEYS[low]
  if (/^f([1-9]|1[0-2])$/.test(low)) return low.toUpperCase()
  if (/^[a-z0-9]$/.test(low)) return low
  return undefined
}

/** About how far one wheel click scrolls, in pixels. */
const WHEEL_PX = 100

/**
 * The `computer` tool calls that carry out one command, in order. `scale` maps screenshot pixels back to screen pixels.
 * `label` is the name the planner's list gave the element a command names: the tool refuses when the number means another one by the time it runs.
 * Throws with a sentence the planner reads when the command cannot be expressed (an unknown key).
 * `inspect`, `say`, `note` and `done` are not actions: the loop handles them itself.
 */
export function toComputer(cmd: Command, scale = 1, label?: string): ComputerInput[] {
  const pt = (x: number, y: number): [number, number] => [Math.round(x * scale), Math.round(y * scale)]
  const el = { ...('element' in cmd ? { element: cmd.element } : {}), ...(label ? { label } : {}) }
  switch (cmd.verb) {
    case 'move': return [{ action: 'mouse_move', coordinate: pt(cmd.x, cmd.y) }]
    case 'click': {
      const action = cmd.button === 'right' ? 'right_click' : cmd.button === 'middle' ? 'middle_click' : cmd.count === 3 ? 'triple_click' : cmd.count === 2 ? 'double_click' : 'left_click'
      return [{ action, coordinate: pt(cmd.x, cmd.y) }]
    }
    case 'drag': return [{ action: 'left_click_drag', start_coordinate: pt(cmd.x, cmd.y), coordinate: pt(cmd.toX, cmd.toY) }]
    case 'scroll': {
      const out: ComputerInput[] = []
      const one = (d: number, neg: string, pos: string): void => {
        if (d) out.push({ action: 'scroll', coordinate: pt(cmd.x, cmd.y), scroll_direction: d < 0 ? neg : pos, scroll_amount: Math.min(50, Math.max(1, Math.round(Math.abs(d * scale) / WHEEL_PX))) })
      }
      one(cmd.dy, 'up', 'down')
      one(cmd.dx, 'left', 'right')
      return out
    }
    case 'type': return [{ action: 'type', text: cmd.text }]
    case 'press': {
      const keys = cmd.keys.map((k) => keyName(k) ?? (() => { throw new Error(`unknown key "${k}"`) })())
      return [{ action: 'key', text: keys.join('+') }]
    }
    case 'hold': case 'release': {
      const k = keyName(cmd.key)
      if (!k || !MODIFIERS.has(k)) throw new Error(`${cmd.verb} takes a modifier (ctrl, alt, shift, super) or "mouse"`)
      return [{ action: cmd.verb === 'hold' ? 'key_down' : 'key_up', text: k }]
    }
    case 'hold_mouse': return [{ action: 'mouse_down', button: cmd.button }]
    case 'release_mouse': return [{ action: 'mouse_up', button: cmd.button }]
    case 'wait': return [{ action: 'wait', duration: cmd.ms / 1000 }]
    case 'el_press': return [{ action: 'press_element', ...el }]
    case 'el_focus': return [{ action: 'focus_element', ...el }]
    case 'el_type': return [{ action: 'type_element', ...el, text: cmd.text }]
    default: return []
  }
}

/** Typed text on one line: shortened, with line breaks spelled out. */
const short = (t: string): string => { const one = t.replace(/\n/g, '\\n').replace(/\t/g, '\\t'); return one.length > 24 ? `${one.slice(0, 24)}…` : one }

/** A command in plain words for the owner's step list. Typed text is shortened, as on the computer tool's own cards. */
export function describe(cmd: Command): string {
  switch (cmd.verb) {
    case 'move': return `Move to (${cmd.x}, ${cmd.y})`
    case 'click': return `${cmd.button === 'left' ? (cmd.count === 2 ? 'Double-click' : cmd.count === 3 ? 'Triple-click' : 'Click') : cmd.button === 'right' ? 'Right-click' : 'Middle-click'} (${cmd.x}, ${cmd.y})`
    case 'drag': return `Drag (${cmd.x}, ${cmd.y}) to (${cmd.toX}, ${cmd.toY})`
    case 'scroll': return `Scroll ${Math.abs(cmd.dy) >= Math.abs(cmd.dx) ? (cmd.dy < 0 ? 'up' : 'down') : cmd.dx < 0 ? 'left' : 'right'} at (${cmd.x}, ${cmd.y})`
    case 'type': return `Type "${short(cmd.text)}"`
    case 'press': return `Press ${cmd.keys.join('+')}`
    case 'hold': return `Hold ${cmd.key}`
    case 'release': return `Release ${cmd.key}`
    case 'hold_mouse': return `Press the ${cmd.button} button`
    case 'release_mouse': return `Release the ${cmd.button} button`
    case 'wait': return `Wait ${cmd.ms} ms`
    case 'inspect': return `Zoom into [${cmd.x}, ${cmd.y}, ${cmd.width}, ${cmd.height}]`
    case 'say': return `Say: ${cmd.text}`
    case 'note': return `Note: ${cmd.text}`
    case 'done': return `Done: ${cmd.text}`
    case 'el_press': return `Press element [${cmd.element}]`
    case 'el_focus': return `Focus element [${cmd.element}]`
    case 'el_type': return `Type "${short(cmd.text)}" into element [${cmd.element}]`
  }
}

/** What the planner's "Confirmed commands" line keeps: the command as it has to be written, with typed text shortened. */
export const confirmedLine = (cmd: Command): string => {
  const text = 'text' in cmd ? short(cmd.text.replace(/["\\]/g, '\\$&')) : ''
  return cmd.verb === 'type' ? `type "${text}"` : cmd.verb === 'el_type' ? `type #${cmd.element} "${text}"` : cmd.raw.slice(0, 80)
}
