import type { Thumb } from '@boathouse/protocol'
import { cap } from '../../util.js'
import { redactSecrets } from '../../redact.js'
import { log } from '../../log.js'
import { optNum, S, str, type ToolCtx, type ToolDef, type TurnState } from '../../tools/types.js'
import { controlFor } from './control.js'
import { SCREEN } from './docker-display.js'
import { boxBrowserFor as browserFor } from './browser.js'
import { elementCenter, elementName, FILE_NOTE, forgetElements, lastElementNumber, pageMapText, rememberElements } from './pagemap.js'
import { a11yArgs, a11yCenter, a11yEntry, forgetA11y, helperCall, nativeLook, staleLabel } from './a11y.js'
import { checkDone, elementLines, lastShot, observe, sig, stepFeedback, type Observation } from './feedback.js'
import { blindPress, clickTarget, focusKind, gestureOf, passwordFocused, passwordGuard, type Sensitive } from './password.js'
import { sandboxFor, type DisplayAction, type Sandbox, type SandboxDisplay } from './sandbox.js'

/** Acting actions per turn before the tool stops. */
export const MAX_ACTIONS_PER_TURN = 60
export const MAX_WAIT_S = 10
const OWNER_HAS_IT = 'The owner is controlling the screen right now. Stop and wait; take a fresh screenshot before you act again.'
const ASKED_OWNER = 'You asked the owner to take the screen. Stop and wait.'
const PASSWORD_FIELD = 'A password field is focused and the owner has the screen. Do not type; wait until they hand it back.'
const PASSWORD_REFUSED = 'A password field is focused. Ask the owner to type it: use request_handoff.'
const LOGIN_REFUSED = 'This click would log in or enter a password, and nobody is approving your actions. Ask the owner to do it: use request_handoff.'

/** Swappable in tests. Defaults ask the browser: undefined off a web page, 'send' when a live browser can't answer. */
export const probes = {
  password: (ctx: ToolCtx['ctx'], id: string) => passwordFocused(ctx, id),
  targetKind: (ctx: ToolCtx['ctx'], id: string, input: Record<string, unknown>): Promise<Sensitive | undefined> => clickTarget(ctx, id, input),
  focusKind: (ctx: ToolCtx['ctx'], id: string, gesture: 'enter' | 'space', every?: boolean): Promise<Sensitive | undefined> => focusKind(ctx, id, gesture, every),
  /** Before the Bot types: 'unknown' (a live browser could not answer) is treated as a password field. */
  passwordGuard: (ctx: ToolCtx['ctx'], id: string): Promise<'password' | 'clear' | 'unknown'> => passwordGuard(ctx, id),
}

/** Turns in which another tool plans the actions and the Bot does not read each step (the screen agent). */
const everyPress = new WeakSet<TurnState>()
/**
 * From here to the end of this turn, whatever could press a control is judged like a click (a drag, a mouse button, a space, a focus that clicks), and the cards name the element.
 * Turns nobody asked this for are judged and shown as they always were.
 */
export const judgeEveryPress = (turn: TurnState): void => void everyPress.add(turn)

/** Where the pointer is; undefined when the box could not say. */
async function pointerAt(sb: Sandbox, id: string): Promise<[number, number] | undefined> {
  const m = /X=(\d+)\s+Y=(\d+)/.exec((await sb.exec(id, 'DISPLAY=:1 xdotool getmouselocation --shell', { timeoutSec: 10 })).output)
  return m ? [Number(m[1]), Number(m[2])] : undefined
}

/** Keys that never put text in a field: leaving it, moving in it, deleting, submitting, and bare modifiers. Anything not listed counts as text (fail closed: xdotool has hundreds of printable keysyms such as exclam, minus, eacute, KP_Add). */
const NON_TEXT_KEYS = new Set([
  'tab', 'iso_left_tab', 'escape', 'esc', 'return', 'enter', 'kp_enter', 'backspace', 'delete', 'kp_delete', 'insert', 'kp_insert',
  'home', 'end', 'page_up', 'page_down', 'prior', 'next', 'up', 'down', 'left', 'right', 'kp_up', 'kp_down', 'kp_left', 'kp_right', 'kp_home', 'kp_end', 'kp_prior', 'kp_next',
  'menu', 'caps_lock', 'num_lock', 'scroll_lock', 'pause', 'print', 'sys_req', 'shift', 'shift_l', 'shift_r', 'control_l', 'control_r', 'alt_l', 'alt_r', 'super_l', 'super_r', 'meta_l', 'meta_r',
])
const SHORTCUT_MODS = ['ctrl', 'control', 'alt', 'super', 'meta']
/** Left and right modifier keysyms count as the plain modifier in a chord (Shift_L+Insert pastes like shift+Insert). */
const MOD_ALIASES: Record<string, string> = { shift_l: 'shift', shift_r: 'shift', control_l: 'ctrl', control_r: 'ctrl', control: 'ctrl' }

/** Does this key press put text in the focused field? Only a known non-text key (Tab, Escape, arrows, F-keys, Return, ctrl/alt shortcuts other than paste) does not; every other keysym counts as text, and so does a paste. */
export function keyTypesText(keys: string): boolean {
  return keys.trim().split(/\s+/).filter(Boolean).some((chord) => {
    const toks = chord.split('+').filter(Boolean).map((k) => MOD_ALIASES[k.toLowerCase()] ?? k.toLowerCase())
    if (!toks.length) return true // a bare "+"
    if (toks.includes('xf86paste')) return true
    if ((toks.includes('insert') || toks.includes('kp_insert')) && toks.includes('shift')) return true
    if (toks.some((k) => SHORTCUT_MODS.includes(k))) return (toks.includes('ctrl') || toks.includes('control')) && toks.includes('v')
    return toks.some((k) => !(k === 'shift' || NON_TEXT_KEYS.has(k) || /^f\d{1,2}$/.test(k)))
  })
}

/** Skip is on for this chat (the Bot's own switch, or a plugin's per-chat grant): nobody approves its actions. Same test as the loop's. */
function autoApproved(c: ToolCtx): boolean {
  const { ctx, t } = c
  if ((ctx.agents.get(t.agent.id) ?? t.agent).skipPermissions) return true
  return ctx.plugins.list().some((m) => { try { return !!m.sessionSkip?.(ctx, t) } catch { return false } })
}
const THUMB_WIDTH = 320
const THUMB_MAX_BYTES = 40_000

export const ACTIONS = ['screenshot', 'zoom', 'left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'mouse_move', 'left_click_drag', 'mouse_down', 'mouse_up', 'type', 'key', 'key_down', 'key_up', 'hold_key', 'scroll', 'wait', 'cursor_position', 'click_element', 'type_element', 'press_element', 'focus_element', 'set_text', 'select_element', 'clipboard_read', 'clipboard_write', 'done'] as const
type Action = (typeof ACTIONS)[number]
/** Actions that name an element by its [n]. The accessibility verb each one tries first; click_element and type_element keep working on page-map numbers. */
const ELEMENT_VERB = { click_element: 'press', press_element: 'press', focus_element: 'focus', select_element: 'select', type_element: 'set_text', set_text: 'set_text' } as const
const isElementAction = (a: unknown): a is keyof typeof ELEMENT_VERB => typeof a === 'string' && Object.prototype.hasOwnProperty.call(ELEMENT_VERB, a)
/** These act like a click on the element (or type into it), so they are classified like one. focus_element only moves focus (but see prepare). */
const CLICKISH = new Set<string>(['type_element', 'press_element', 'select_element', 'set_text'])
const SILENT = new Set<string>(['screenshot', 'zoom', 'wait', 'cursor_position', 'mouse_move', 'clipboard_read', 'done'])
const DIRS = ['up', 'down', 'left', 'right'] as const
const MODS = ['ctrl', 'shift', 'alt', 'super'] as const
const BUTTONS = ['left', 'middle', 'right'] as const
/** Clipboard text over this is refused on write and cut on read. */
export const MAX_CLIPBOARD_CHARS = 100_000
const CLIPBOARD_NA = 'The clipboard is not available on this computer.'
const NO_XCLIP = 'The clipboard tool did not run (the computer image may need a rebuild: ask the owner to run pnpm box:build and press Update for your computer in Settings > Computer; Update keeps your files).'

/** Timing seams for tests. */
export const timing = { settleMs: 400, sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }
/** Keys a Bot has pressed down with key_down and not yet released, per Bot. The password guard judges a new key together with these. */
const heldKeys = new Map<string, Set<string>>()
/** Shift_L and shift are one key: the same name goes in and comes out. */
const heldName = (key: string): string => MOD_ALIASES[key.toLowerCase()] ?? key.toLowerCase()
/** This key is up again. Also for a caller that let go of it straight on the display: a key wrongly kept here turns the next letter into a shortcut for the password guard. */
export function forgetHeldKey(agentId: string, key: string): void {
  const set = heldKeys.get(agentId)
  if (set?.delete(heldName(key)) && !set.size) heldKeys.delete(agentId)
}
/** The Bot is gone or its box restarted: forget what was held and every element number. (The keys die with the box.) */
export function forgetInput(agentId: string): void {
  heldKeys.delete(agentId)
  forgetA11y(agentId)
  forgetElements(agentId)
}
/** The turn is over: a key left down would still be down at the next one. Release each (best effort) and forget the numbers of this look. */
export async function releaseHeldKeys(ctx: ToolCtx['ctx'], agentId: string): Promise<void> {
  const keys = [...(heldKeys.get(agentId) ?? [])]
  heldKeys.delete(agentId)
  forgetA11y(agentId)
  if (!keys.length) return
  try {
    const d = sandboxFor(ctx, agentId).display
    for (const key of keys) await d?.input(agentId, { type: 'keyup', key }).catch(() => undefined)
  } catch { /* no box to release in */ }
}
const counts = new WeakMap<TurnState, number>()
/** Count one acting action against the turn's cap (shared with computer_window). False when the cap is spent. */
export function takeAction(turn: TurnState): boolean {
  const n = (counts.get(turn) ?? 0) + 1
  if (n > MAX_ACTIONS_PER_TURN) return false
  counts.set(turn, n)
  return true
}
export const ACTION_LIMIT = 'Action limit reached for this turn; tell the owner what you did and what is left.'

const coord = (v: unknown, name: string): [number, number] => {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === 'number' && Number.isInteger(n))) throw new Error(`"${name}" must be [x, y] in screen pixels`)
  return [v[0], v[1]]
}
const rawCoord = (i: Record<string, unknown>): [number, number] | undefined => (Array.isArray(i.coordinate) && i.coordinate.length === 2 ? (i.coordinate as [number, number]) : undefined)

/** Region [x, y, width, height] for zoom, in screen pixels. */
export function zoomRegion(i: Record<string, unknown>, scale = 1): { x: number; y: number; width: number; height: number } {
  const r = i.region
  if (!Array.isArray(r) || r.length !== 4 || !r.every((n) => typeof n === 'number' && Number.isInteger(n))) throw new Error('"region" must be [x, y, width, height] in screen pixels')
  const [x, y, w, h] = r.map((n) => Math.round(n * scale))
  return { x, y, width: w, height: h }
}
/** The small-frame request: a whole number from 16 to the screen width, or undefined. */
export function maxWidthOf(i: Record<string, unknown>): number | undefined {
  if (i.max_width === undefined) return undefined
  const w = i.max_width
  if (typeof w !== 'number' || !Number.isInteger(w) || w < 16 || w > SCREEN.width) throw new Error(`"max_width" must be a whole number from 16 to ${SCREEN.width}`)
  return w
}

/** The model's action as the sandbox's DisplayAction (or undefined for the read-only ones). Coordinates are mapped back by `scale`. */
export function toDisplayAction(i: Record<string, unknown>, scale = 1): DisplayAction | undefined {
  const a = i.action as Action
  const pt = (v: unknown, name: string): { x: number; y: number } => {
    const [x, y] = coord(v, name)
    return { x: Math.round(x * scale), y: Math.round(y * scale) }
  }
  const at = (name = 'coordinate'): { x: number; y: number } => pt(i[name], name)
  const mods = (): { modifiers?: string[] } => {
    const m = i.modifiers
    if (m === undefined) return {}
    if (!Array.isArray(m) || !m.every((k) => (MODS as readonly string[]).includes(k as string))) throw new Error(`"modifiers" must be a list of ${MODS.join(', ')}`)
    return m.length ? { modifiers: m as string[] } : {}
  }
  const btn = (): { button?: (typeof BUTTONS)[number] } => {
    if (i.button === undefined) return {}
    if (!BUTTONS.includes(i.button as never)) throw new Error('"button" must be left, middle or right')
    return { button: i.button as (typeof BUTTONS)[number] }
  }
  switch (a) {
    case 'left_click': return { type: 'click', ...at(), ...mods() }
    case 'right_click': return { type: 'click', ...at(), button: 'right', ...mods() }
    case 'middle_click': return { type: 'click', ...at(), button: 'middle', ...mods() }
    case 'double_click': return { type: 'click', ...at(), count: 2, ...mods() }
    case 'triple_click': return { type: 'click', ...at(), count: 3, ...mods() }
    case 'mouse_move': return { type: 'move', ...at() }
    case 'left_click_drag': {
      const from = at('start_coordinate')
      const path = i.path === undefined ? undefined : (() => {
        if (!Array.isArray(i.path) || i.path.length < 1 || i.path.length > 20) throw new Error('"path" must be 1 to 20 [x, y] points')
        return i.path.map((p, n) => pt(p, `path[${n}]`))
      })()
      if (path && i.coordinate === undefined) return { type: 'drag', ...from, path, ...btn() }
      const to = at()
      return { type: 'drag', ...from, toX: to.x, toY: to.y, ...(path ? { path } : {}), ...btn() }
    }
    case 'mouse_down': return { type: 'mousedown', ...(i.coordinate === undefined ? {} : at()), ...btn() }
    case 'mouse_up': return { type: 'mouseup', ...(i.coordinate === undefined ? {} : at()), ...btn() }
    case 'type': return { type: 'type', text: str(i.text, 'text') }
    case 'key': return { type: 'key', keys: str(i.text, 'text') }
    case 'key_down': return { type: 'keydown', key: str(i.text, 'text') }
    case 'key_up': return { type: 'keyup', key: str(i.text, 'text') }
    case 'hold_key': return { type: 'hold', key: str(i.text, 'text'), seconds: optNum(i.duration) ?? 1 }
    case 'scroll': {
      const dir = i.scroll_direction
      if (!DIRS.includes(dir as never)) throw new Error('"scroll_direction" must be up, down, left or right')
      const amount = i.scroll_amount === undefined ? 3 : i.scroll_amount
      if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > 50) throw new Error('"scroll_amount" must be a whole number from 1 to 50')
      return { type: 'scroll', ...at(), dir: dir as (typeof DIRS)[number], amount, ...mods() }
    }
    default: return undefined
  }
}

/** `bot`, in a turn whose every press is judged: also say what `[n]` is, as the latest list names it (never the name the model gave), so a card shows what will be pressed. */
const label = (i: Record<string, unknown>, bot?: string): string => {
  const agentId = i._every === true ? bot : undefined
  const name = agentId && isElementAction(i.action) && typeof i.element === 'number' ? a11yEntry(agentId, i.element)?.shown || elementName(agentId, i.element) : ''
  const el = `element [${String(i.element)}]${name ? ` ${JSON.stringify(name.length > 60 ? `${name.slice(0, 60)}…` : name)}` : ''}`
  const c = rawCoord(i)
  const at = c ? ` (${c[0]}, ${c[1]})` : ''
  switch (i.action) {
    case 'left_click': return `Click${at}`
    case 'right_click': return `Right-click${at}`
    case 'middle_click': return `Middle-click${at}`
    case 'double_click': return `Double-click${at}`
    case 'triple_click': return `Triple-click${at}`
    case 'left_click_drag': return `Drag ${Array.isArray(i.start_coordinate) ? `(${i.start_coordinate.join(', ')}) to` : 'to'}${at}`
    case 'type': { const t = String(i.text ?? ''); return `Type "${t.length > 24 ? `${t.slice(0, 24)}…` : t}"` }
    case 'click_element': return `Click ${el}${at}`
    case 'type_element': { const t = String(i.text ?? ''); return `Type "${t.length > 24 ? `${t.slice(0, 24)}…` : t}" into ${el}${at}` }
    case 'press_element': return `Press ${el}${at}`
    case 'focus_element': return agentId && typeof i.element === 'number' && !a11yEntry(agentId, i.element) ? `Click ${el} to focus it${at}` : `Focus ${el}${at}` // only the accessibility tree focuses without a click
    case 'select_element': return `Select ${el}${at}`
    case 'set_text': { const t = String(i.text ?? ''); return `Set the text of ${el} to "${t.length > 24 ? `${t.slice(0, 24)}…` : t}"${at}` }
    case 'key': return `Press ${String(i.text ?? '')}`
    case 'key_down': return `Hold down ${String(i.text ?? '')}`
    case 'key_up': return `Release ${String(i.text ?? '')}`
    case 'hold_key': return `Hold ${String(i.text ?? '')} for ${String(i.duration ?? 1)}s`
    case 'mouse_down': return `Press the ${String(i.button ?? 'left')} button${at}`
    case 'mouse_up': return `Release the ${String(i.button ?? 'left')} button${at}`
    case 'clipboard_write': return `Copy ${String(i.text ?? '').length} characters to the clipboard`
    case 'clipboard_read': return 'Read the clipboard'
    case 'zoom': return `Zoom into ${Array.isArray(i.region) ? `[${i.region.join(', ')}]` : 'a region'}`
    case 'scroll': return `Scroll ${String(i.scroll_direction ?? '')}${at}${Array.isArray(i.modifiers) && i.modifiers.length ? ` with ${i.modifiers.join('+')}` : ''}`
    default: return String(i.action)
  }
}

/** A still taken while the owner held the screen is not attached, so it never lands in the transcript. */
async function shot(c: ToolCtx, d: SandboxDisplay, maxWidth = SCREEN.width): Promise<{ width: number; height: number; kept: boolean; sig?: string }> {
  const id = c.t.agent.id
  const control = controlFor(c.ctx)
  const epoch = control.epoch(id)
  if (control.active(id) || control.blocksBot(id)) return { width: 0, height: 0, kept: false }
  // The model sees where the pointer is. Change detection uses the second, pointerless one (a pointer that moved is not a change), at full size: a ticked box is lost in the thumbnail.
  const full = await d.screenshot(id, { maxWidth, pointer: true })
  if (control.epoch(id) !== epoch || control.active(id)) return { width: full.width, height: full.height, kept: false }
  let thumb: Thumb | undefined
  let still = full.jpegBase64
  try {
    const t = await d.screenshot(id, { maxWidth: THUMB_WIDTH, pixels: true })
    if (control.epoch(id) !== epoch || control.active(id)) return { width: full.width, height: full.height, kept: false }
    still = t.pixels || t.jpegBase64
    if (t.jpegBase64.length * 0.75 <= THUMB_MAX_BYTES) thumb = { dataBase64: t.jpegBase64, width: t.width, height: t.height }
  } catch { /* the thumbnail is a nicety */ }
  c.attach?.([{ mediaType: 'image/jpeg', dataBase64: full.jpegBase64 }], thumb)
  return { width: full.width, height: full.height, kept: true, sig: sig(still) }
}

/** Does the screen look different from when this turn last listed its elements? Compared by the same fingerprint as the step feedback; true when there is no list yet. */
export async function movedSinceLook(turn: TurnState, d: SandboxDisplay, id: string): Promise<boolean> {
  const was = lastShot(turn)
  if (!was) return true
  const s = await d.screenshot(id, { maxWidth: THUMB_WIDTH, pixels: true })
  return sig(s.pixels || s.jpegBase64) !== was
}

/** Page map for the focused Chromium window ('' when it is not a browser or the map fails), and what the step feedback compares. */
async function look(c: ToolCtx, sb: Sandbox, shotSig = ''): Promise<{ map: string; obs: Observation }> {
  const id = c.t.agent.id
  let info = ''
  try { info = (await sb.exec(id, 'DISPLAY=:1 xdotool getactivewindow getwindowclassname getwindowname', { timeoutSec: 5 })).output } catch { /* not a browser window */ }
  const title = (info.trim().split('\n').at(-1) ?? '').replace(/ - Chromium$/i, '').trim()
  const obs: Observation = { title, url: '', focus: '', elements: [], shot: shotSig, dialog: '' }
  const browser = /chromium/i.test(info)
  let map = ''
  try {
    map = await pageMapText(id, info, browser ? await browserFor(c.ctx, c.t.agent).cdp(id) : null)
  } catch (e) {
    log.warn('computer', '[computer] page map failed:', { extra: e instanceof Error ? e.message : String(e) })
    rememberElements(id, [])
  }
  // Native windows from the accessibility tree, numbered after the page map; the page map stays the source of truth for the web.
  const listed = lastElementNumber(id) // not `map`: a page with nothing to number can still carry FILE_NOTE, and then the browser window's own list is the fallback
  const native = await nativeLook(sb, id, { first: listed + 1, hasPageMap: listed > 0, activeTitle: browser ? undefined : title, signal: c.signal }).catch((e) => {
    log.warn('computer', '[computer] accessibility read failed:', { extra: e instanceof Error ? e.message : String(e) })
    return ''
  })
  if (native) map = map ? `${map}\n${native}` : native
  obs.elements = elementLines(map)
  if (browser) {
    const cdp = await browserFor(c.ctx, c.t.agent).cdp(id).catch(() => null)
    try {
      const r = await cdp?.send('Target.getTargets') as { targetInfos?: { type: string; title?: string; url?: string }[] } | undefined
      const pages = (r?.targetInfos ?? []).filter((t) => t.type === 'page')
      obs.url = (pages.find((p) => p.title && title.includes(p.title)) ?? pages[0])?.url ?? ''
    } catch { /* the URL is a nicety */ } finally { cdp?.close() }
  }
  return { map, obs }
}

const stepKey = (i: Record<string, unknown>): string => JSON.stringify([i.action, i.coordinate, i.element, i.text, i.scroll_direction])

/** Is this answer the tool's refusal because the owner has (or was asked to take) the screen? The whole answer must be one of these sentences: a result that quotes a page may contain any of them. */
export const refusedForOwner = (answer: string): boolean => answer === OWNER_HAS_IT || answer === ASKED_OWNER || answer === PASSWORD_FIELD

async function held(c: ToolCtx, action: string): Promise<string> {
  const id = c.t.agent.id
  const control = controlFor(c.ctx)
  if (action === 'type' && control.active(id) && await probes.password(c.ctx, id)) return PASSWORD_FIELD
  if (control.handoffPending(id) && !control.active(id)) return ASKED_OWNER
  return OWNER_HAS_IT
}

/** Was this classified as sensitive, so that the owner was asked (or the action refused)? */
const judged = (i: Record<string, unknown>): boolean => i._sensitive === 'login' || i._sensitive === 'payment' || i._sensitive === 'send'

export const computerTool: ToolDef = {
  name: 'computer',
  description:
    `See and operate your computer's screen (${SCREEN.width}x${SCREEN.height} pixels, origin top left). Start with action "screenshot". Every action that changes something returns a fresh screenshot. ` +
    'Every acting action also returns what changed (URL, title, new or gone elements). Put the result you expect in "expect" and check it against the new screenshot; on a mismatch retry or try another way, and never repeat an action that changed nothing. Before you tell the owner a screen task is finished, call action "done" with "evidence": text visible on screen that proves the goal (a confirmation message, the target page title or URL); if it is refused, keep going or name the blocker. A browser (Chromium) opens on the screen with your first screenshot; use ctrl+l to type an address. It opens no file dialogs: to attach a file to a page, use boathouse_browser and its upload action; Save as and Save as PDF do not work there, so use the page\'s own download (it goes to /tmp/downloads). A PDF you filled in or drew on there cannot be saved with your changes: change the file from box_shell instead. GUI programs you start from box_shell with DISPLAY=:1 appear here too. To select a range, hold shift or ctrl through "modifiers"; key_down/key_up, hold_key and mouse_down/mouse_up give finer control, and "zoom" shows a region at full detail. clipboard_read and clipboard_write use your computer\'s clipboard, which the browser shares, so what the owner copied there can be read: to enter long text, clipboard_write it and press ctrl+v (type is capped at 2000 characters). Windows and launching apps: use the computer_window tool. Screenshots cost tokens: take one only when you need to see. Coordinates are [x, y] pixels. When a page map or a list of native windows is attached, elements are numbered [n] (the list says which Look it is): prefer element actions to coordinates. press_element, focus_element, select_element, set_text (replaces the text of a field), click_element and type_element take that number; add "label" with the element\'s name as you saw it, and the action stops with a message if the number now means something else. Windows with no accessibility tree (terminals, some Java or SDL apps) are not seen: use the screenshot and the keyboard. The owner may be watching, and may take control: if you are told they did, stop and wait.',
  properties: {
    action: { type: 'string', enum: [...ACTIONS], description: 'What to do' },
    coordinate: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2, description: '[x, y] for clicks, mouse_move, scroll and the end of a drag' },
    start_coordinate: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2, description: '[x, y] where a left_click_drag starts' },
    text: S('Text to type (type, type_element, set_text), key names such as "Return" or "ctrl+l" (key), one key name such as "shift" (key_down, key_up, hold_key), or the text to copy (clipboard_write)'),
    element: { type: 'integer', description: 'The [n] from the latest page map or window list, for the element actions (click_element, type_element, press_element, focus_element, set_text, select_element)' },
    label: S('For the element actions: the name of the element as you saw it in the list; if [n] now has another name the action is not done'),
    scroll_direction: { type: 'string', enum: [...DIRS], description: 'For action "scroll"' },
    scroll_amount: { type: 'integer', minimum: 1, maximum: 50, description: 'Wheel clicks for "scroll" (a whole number, default 3)' },
    duration: { type: 'number', description: `Seconds for "wait" (max ${MAX_WAIT_S}) or for "hold_key" (0.1 to 10)` },
    modifiers: { type: 'array', items: { type: 'string', enum: [...MODS] }, maxItems: 4, description: 'Keys held during a click or scroll, e.g. ["ctrl"] for ctrl+scroll or ["shift"] to extend a selection' },
    button: { type: 'string', enum: [...BUTTONS], description: 'Mouse button for left_click_drag, mouse_down and mouse_up (default left)' },
    path: { type: 'array', items: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2 }, minItems: 1, maxItems: 20, description: 'left_click_drag: [x, y] points to pass through on the way (at most 20); with a path, coordinate may be left out and the last point is the end' },
    region: { type: 'array', items: { type: 'integer' }, minItems: 4, maxItems: 4, description: 'For "zoom": [x, y, width, height] in screen pixels (width and height at least 16). Returns that part of the screen at full detail, to read small text' },
    max_width: { type: 'integer', minimum: 16, maximum: SCREEN.width, description: `Widest picture to return for "screenshot" and "zoom" (default ${SCREEN.width}); smaller costs fewer tokens` },
    expect: S('What you expect this action to change (checked against the next screenshot)'),
    evidence: S('For action "done": text on screen that proves the goal was reached'),
  },
  required: ['action'],
  // Looking is free; changing the screen goes through the `computer` approval surface.
  surface: (i) => (typeof i.action === 'string' && SILENT.has(i.action) ? undefined : 'computer'),
  // Login, payment and send clicks, and Enter/Space on a send-like control, still ask even when the surface is set to always-allow. Web pages are judged from the page, native windows from the accessibility tree; a window with no tree is not seen.
  prepare: async (input, c) => {
    let next = input
    const id = c.t.agent.id
    if (isElementAction(next.action)) {
      const n = optNum(next.element)
      const at = n !== undefined && Number.isInteger(n) ? elementCenter(id, n) ?? a11yCenter(id, n) : undefined
      if (at) next = { ...next, coordinate: at }
    }
    // Marked in the input (a `_` field is the server's own), so the probes, the card and the run read the same answer.
    const every = everyPress.has(c.turn)
    if (every) next = { ...next, _every: true }
    const act = next.action
    const kinds: (Sensitive | undefined)[] = []
    const button = every && (act === 'mouse_down' || act === 'mouse_up')
    if (button && next.coordinate === undefined) {
      // Without a point it happens where the pointer is. Pinned there, so that what is judged is what gets pressed; a pointer nobody can find is at least a send.
      const at = await (async () => pointerAt(sandboxFor(c.ctx, c.t.agent), id))().catch(() => undefined)
      if (at) next = { ...next, coordinate: at }
      else kinds.push('send')
    }
    const focusClicks = every && act === 'focus_element' && !(typeof next.element === 'number' && a11yEntry(id, next.element)) // only the accessibility tree focuses without a click
    const click = CLICKISH.has(act as string) || button || focusClicks || (typeof act === 'string' && act.includes('click'))
    const gesture = CLICKISH.has(act as string) ? undefined : gestureOf(act, next.text, every) // an element action's Enter is judged with its click
    // A drag presses where it starts and lets go where it ends (the last point of its path when it names no other).
    const presses = every && act === 'left_click_drag' ? [{ ...next, coordinate: next.start_coordinate }, { ...next, coordinate: next.coordinate ?? (Array.isArray(next.path) ? next.path.at(-1) : undefined) }] : [next]
    if (click) for (const i of presses) kinds.push(await probes.targetKind(c.ctx, id, i))
    if (gesture) kinds.push(await probes.focusKind(c.ctx, id, gesture, every))
    if (every && blindPress(act, next.text)) kinds.push('send')
    const kind = kinds.find((k) => k === 'login') ?? kinds.find((k) => k === 'payment') ?? kinds.find((k) => k === 'send')
    return kind ? { ...next, _sensitive: kind } : next
  },
  destructive: (i) => judged(i),
  gateWhenTainted: true,
  // Typed text and keys can be passwords: the audit log and approval rule keep the length only (`textChars`).
  auditRedact: ['text'],
  summary: (i, x) => label(i, x?.agent.id),
  detail: (i, x) => label(i, x?.agent.id),
  // The card the owner sees, in plain words. Typed text shows only as the (shortened) label, as in the summary.
  present: async (_ctx, i, o) => ({ title: "Use the Bot's screen?", fields: [{ label: 'Action', value: label(i, o.agent.id) }] }),
  async run(input, c) {
    let i = input
    const action = i.action as Action
    if (!ACTIONS.includes(action)) throw new Error(`Unknown action "${String(i.action)}"`)
    const { ctx } = c
    const id = c.t.agent.id
    // Skip waives the card, and a login click is not one of the kernel's floors: the owner types their own passwords.
    if (i._sensitive === 'login' && autoApproved(c)) return LOGIN_REFUSED
    const sb = sandboxFor(ctx, c.t.agent)
    const d = sb.display
    if (!d) throw new Error('This computer has no screen.')
    const control = controlFor(ctx)
    if (control.blocksBot(id)) return held(c, action)
    if ((await d.ensure(id)) === 'unavailable') throw new Error('This computer has no screen yet: the display image is not built. Ask the owner to build it (pnpm box:build) and press Update for your computer in Settings > Computer; Update keeps your files.')
    if (isElementAction(action)) {
      const n = optNum(i.element)
      if (n === undefined || !Number.isInteger(n)) throw new Error('"element" must be the [n] from the page map or window list')
      const at = rawCoord(i) ?? elementCenter(id, n) ?? a11yCenter(id, n)
      if (!at) throw new Error(`No element [${n}]. Take a new screenshot (a new look) first.`)
      // The number may have moved to another element since the model looked: its label says what it meant.
      const stale = staleLabel(n, a11yEntry(id, n)?.shown ?? elementName(id, n), i.label)
      if (stale) return stale
      i = { ...i, coordinate: at }
    }

    const acting = !SILENT.has(action)
    if (acting && !takeAction(c.turn)) return ACTION_LIMIT
    // The awaits above can outlast the owner reaching for the mouse: ask again right before acting.
    if (control.blocksBot(id)) return held(c, action)
    const raw = rawCoord(i)
    ctx.audit.log('computer_action', id, { agentId: id, action, ...(raw ? { coordinate: raw } : {}), ...(isElementAction(action) && typeof i.element === 'number' ? { element: i.element } : {}), ...(typeof i.text === 'string' ? { textLen: i.text.length } : {}) })
    control.botActed(id)

    if (action === 'done') {
      const s = await shot(c, d)
      if (!s.kept) return OWNER_HAS_IT
      const seen = await look(c, sb, s.sig)
      return checkDone(c.turn, typeof i.evidence === 'string' ? i.evidence : '', seen.obs, seen.map.replace(FILE_NOTE, '')).message // our own words are no evidence
    }
    if (action === 'wait') {
      const s = Math.min(Math.max(optNum(i.duration) ?? 1, 0), MAX_WAIT_S)
      await timing.sleep(s * 1000)
      return `Waited ${s}s.`
    }
    if (action === 'cursor_position') {
      const at = await pointerAt(sb, id)
      if (!at) throw new Error('Could not read the cursor position')
      return `Cursor at [${at[0]}, ${at[1]}]`
    }
    if (action === 'zoom') {
      if (!d.zoom) throw new Error('Zoom is not available on this computer.')
      const epoch = control.epoch(id)
      const z = await d.zoom(id, zoomRegion(i), { maxWidth: maxWidthOf(i), signal: c.signal })
      // Same rule as a screenshot: nothing taken while the owner held the screen is kept.
      if (control.epoch(id) !== epoch || control.active(id) || control.blocksBot(id)) return OWNER_HAS_IT
      c.attach?.([{ mediaType: 'image/jpeg', dataBase64: z.jpegBase64 }])
      return `Zoomed picture attached (${z.width}x${z.height}) of region [${(i.region as number[]).join(', ')}].`
    }
    if (action === 'clipboard_read') {
      if (!sb.execArgv) return CLIPBOARD_NA
      const r = await sb.execArgv(id, ['xclip', '-selection', 'clipboard', '-o'], { as: 'bot', timeoutSec: 10, signal: c.signal })
      if (r.exitCode !== 0) return /not found|no such file|executable file/i.test(r.output) ? NO_XCLIP : 'The clipboard is empty (or holds something that is not text).'
      const text = redactSecrets(r.output)
      // A cut can split a secret that no longer matches its shape, so the cut also drops the word it lands in.
      return text.length > MAX_CLIPBOARD_CHARS ? `${text.slice(0, MAX_CLIPBOARD_CHARS).replace(/\S*$/, '')}\n[cut: the clipboard holds more than ${MAX_CLIPBOARD_CHARS} characters]` : (text || 'The clipboard is empty.')
    }
    if (action === 'clipboard_write') {
      const text = str(i.text, 'text')
      if (!text) throw new Error('"text" must not be empty')
      if (text.length > MAX_CLIPBOARD_CHARS) return `That is too long for the clipboard (${text.length} characters; the limit is ${MAX_CLIPBOARD_CHARS}). Split it.`
      // The paste that follows is the leak, so a password field (or an unknown one) is refused before the text goes in. Same rule as typing.
      if ((await probes.passwordGuard(ctx, id)) !== 'clear') return PASSWORD_REFUSED
      if (!sb.execArgv) return CLIPBOARD_NA
      // The text goes on stdin only. xclip forks to keep the selection, which can keep this exec open until its timeout, so success is judged by reading the clipboard back.
      const w = await sb.execArgv(id, ['xclip', '-selection', 'clipboard', '-i'], { as: 'bot', input: text, timeoutSec: 10, signal: c.signal })
      if (/not found|no such file|executable file/i.test(w.output)) return NO_XCLIP
      const back = await sb.execArgv(id, ['xclip', '-selection', 'clipboard', '-o'], { as: 'bot', timeoutSec: 10, signal: c.signal })
      if (back.exitCode !== 0 || back.output !== text) return 'The clipboard did not take the text. Try again.'
      return `Copied ${text.length} characters to the clipboard. Paste with ctrl+v where the cursor is.`
    }
    if (action === 'screenshot') {
      // The browser belongs to its own user, so the Bot cannot start it from its shell: the first look starts it.
      if (sb.isolated && sb.pipe) await browserFor(ctx, c.t.agent).ensure(id).catch(() => undefined)
      const s = await shot(c, d, maxWidthOf(i))
      if (!s.kept) return OWNER_HAS_IT
      const { map, obs } = await look(c, sb, s.sig)
      observe(c.turn, obs)
      // Clicks are not rescaled, so a smaller picture has to say so.
      const small = s.width < SCREEN.width ? ` It is smaller than the screen: coordinates are screen pixels (${SCREEN.width}x${SCREEN.height}), so multiply positions in this picture by ${Number((SCREEN.width / s.width).toFixed(3))}.` : ''
      return `Screenshot attached (${s.width}x${s.height}).${small}${map ? `\n${map}` : ''}`
    }
    if (isElementAction(action)) {
      const [x, y] = raw!
      const n = i.element as number
      const typing = action === 'type_element' || action === 'set_text'
      if (typing && control.active(id)) return held(c, 'type')
      const text = typing ? str(i.text, 'text') : ''
      const e = a11yEntry(id, n)
      // set_text and type_element never reach a password field, whatever the tree says about its value.
      if (typing && e?.states.includes('password')) return PASSWORD_REFUSED
      let done = false
      // A native element is acted on through the tree first (right app, right role and name: the box checks both). Newlines need real keys, so they take the click path.
      if (e && !(typing && /[\n\r]/.test(text))) {
        const verb = ELEMENT_VERB[action]
        const r = await helperCall(sb, id, e.user, a11yArgs(verb, e), { ...(verb === 'set_text' ? { input: text } : {}), signal: c.signal })
        if (r.kind === 'ok') done = true
        else if (r.kind === 'exit' && r.code === 3) return `Element [${n}] changed on screen since your look. Take a new look.`
        else if (r.kind === 'exit' && r.code === 5) return PASSWORD_REFUSED
        // anything else (no such action, an old image): fall back to the centre click below
      }
      if (!done) {
        // A focus the tree was to do was not judged as a click, so the click it falls back to is judged here. Nobody approved that click.
        if (i._every === true && action === 'focus_element' && !judged(i) && await probes.targetKind(ctx, id, { action, coordinate: raw, _every: true })) return `Element [${n}] cannot take the focus without a click, and a click would press it. Nothing was done. Use press_element if that is what you want.`
        await d.input(id, { type: 'click', x, y }, { signal: c.signal })
        // The click is what focuses the field, so judge after it.
        if (typing) {
          if ((await probes.passwordGuard(ctx, id)) !== 'clear') return PASSWORD_REFUSED
          await d.input(id, { type: 'type', text }, { signal: c.signal })
        }
      }
      await timing.sleep(timing.settleMs)
      const s = await shot(c, d)
      if (!s.kept) return OWNER_HAS_IT
      const { map, obs } = await look(c, sb, s.sig)
      const fb = stepFeedback(c.turn, stepKey(i), obs, typeof i.expect === 'string' ? i.expect : undefined)
      return cap(`Done: ${label(i)}. A fresh screenshot is attached.${fb ? `\n${fb}` : ''}${map ? `\n${map}` : ''}`)
    }
    const da = toDisplayAction(i)!
    if (da.type === 'type' && control.active(id)) return held(c, action)
    // A held printable key types into the focused field like `key` does; releasing one types nothing.
    // Keys already held down (key_down) count too: a held shift or ctrl turns the next key into a chord (shift+Insert and ctrl+v paste), and hold/keydown run without --clearmodifiers.
    const downKeys = heldKeys.get(id)
    const withHeld = (k: string): string => (downKeys?.size ? [...downKeys!, k].join('+') : k)
    // The middle button pastes the PRIMARY selection (X11), so pressing or releasing it over a password field is a paste.
    const middlePaste = (da.type === 'mousedown' || da.type === 'mouseup') && da.button === 'middle'
    const typesText = middlePaste || da.type === 'type' || (da.type === 'key' && keyTypesText(downKeys?.size ? da.keys.trim().split(/\s+/).map(withHeld).join(' ') : da.keys)) || ((da.type === 'keydown' || da.type === 'hold') && keyTypesText(withHeld(da.key)))
    if (typesText && (await probes.passwordGuard(ctx, id)) !== 'clear') return PASSWORD_REFUSED
    if (da.type === 'keydown' || da.type === 'keyup') {
      c.signal.throwIfAborted() // stopped while it waited above: nothing goes down, so nothing is recorded
      // A keydown is recorded BEFORE the input runs: a stop or timeout after xdotool ran rejects the call, but the key is still down on the X server. A key is forgotten only after a keyup succeeds.
      if (da.type === 'keydown') heldKeys.set(id, (heldKeys.get(id) ?? new Set<string>()).add(heldName(da.key)))
      await d.input(id, da, { signal: c.signal })
      if (da.type === 'keyup') forgetHeldKey(id, da.key)
      await timing.sleep(timing.settleMs)
      const s = await shot(c, d)
      if (!s.kept) return OWNER_HAS_IT
      const { map, obs } = await look(c, sb, s.sig)
      const fb = stepFeedback(c.turn, stepKey(i), obs, typeof i.expect === 'string' ? i.expect : undefined)
      return cap(`Done: ${label(i)}. A fresh screenshot is attached.${fb ? `\n${fb}` : ''}${map ? `\n${map}` : ''}`)
    }
    if (action === 'mouse_move') {
      await d.input(id, da, { signal: c.signal })
      return `Moved the pointer to [${raw![0]}, ${raw![1]}].`
    }
    await d.input(id, da, { signal: c.signal })
    await timing.sleep(timing.settleMs)
    const s = await shot(c, d)
    if (!s.kept) return OWNER_HAS_IT
    const { map, obs } = await look(c, sb, s.sig)
    const fb = stepFeedback(c.turn, stepKey(i), obs, typeof i.expect === 'string' ? i.expect : undefined)
    return cap(`Done: ${label(i)}. A fresh screenshot is attached.${fb ? `\n${fb}` : ''}${map ? `\n${map}` : ''}`)
  },
}
