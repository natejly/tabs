import type { Ctx } from '../../ctx.js'
import { boxBrowserFor as browserFor } from './browser.js'
import type { CdpClient } from './cdp.js'
import { attach, originOf } from './pagemap.js'
import { SEND_VERBS } from '../boathouse-browser/policy.js'
import { a11yEntry, atArgs, type A11yUser, FOCUS_ARGS, helperCall, lastWindows } from './a11y.js'
import { sandboxFor } from './sandbox.js'
import type { Sandbox } from '../../slots.js'

export type Sensitive = 'login' | 'payment' | 'send'

/** What a control's label is, from the visible words. Unknown text is not sensitive. */
export function classifyControl(text: string): Sensitive | undefined {
  const t = text.toLowerCase()
  if (/\b(log ?in|sign ?in|login|password)\b/.test(t)) return 'login'
  if (/\b(pay|payment|checkout|purchase|buy|order|place order|subscribe|transfer|donate)\b/.test(t)) return 'payment'
  if (SEND_VERBS.test(t)) return 'send'
  return undefined
}

export type Gesture = 'click' | 'enter' | 'space'
/** What the page says about one element. `entry`: a text-entry control; `named`: it has a visible name. */
export interface Facts { tag: string; type: string; role: string; iframe: boolean; inForm: boolean; composerNear: boolean; pointer: boolean; entry: boolean; named: boolean; text: string }

const buttonLike = (f: Facts): boolean => f.tag === 'BUTTON' || f.role === 'button' || (f.tag === 'INPUT' && /^(submit|image|button|reset)$/.test(f.type))

/** Pure verdict for a gesture on the element the page reported. Login and payment always win; a mislabelled button is judged by where it sits, not what it says. */
export function kindOf(f: Facts, gesture: Gesture): Sensitive | undefined {
  const base = classifyControl(f.text)
  if (f.entry && gesture === 'space') return undefined // typing a space; passwords have their own check
  if (f.entry && gesture === 'enter') return base === 'login' || base === 'payment' ? base : 'send'
  if (base === 'login' || base === 'payment') return base
  if (f.iframe || base === 'send') return 'send' // an iframe's inside cannot be seen from here
  if (buttonLike(f)) return f.type === 'submit' || f.type === 'image' || f.inForm || f.composerNear || !f.named ? 'send' : undefined
  return gesture === 'click' && f.pointer && f.composerNear ? 'send' : undefined // a div used as a send button
}

const TYPING = new Set<unknown>(['type', 'type_element', 'set_text'])
const KEYING = new Set<unknown>(['key', 'key_down', 'hold_key'])
const ENTER = /^(return|enter|kp_enter)$/
const ENTER_KEY = /^(return|enter|kp_enter|iso_enter|linefeed)$/
const SPACE_KEY = /^(space|kp_space)$/
const MOD_KEY = /^(shift|ctrl|control|alt|super|meta)(_[lr])?$/
const keyNames = (text: unknown): string[] => (typeof text === 'string' ? text.toLowerCase().split(/[\s+]+/) : [])

/**
 * Enter or Space as the model's key/type text would press it. `every`: whatever could press a control, for a caller that acts without the Bot reading each step
 * (judgeEveryPress in tool.ts). Then typed text counts as the key presses it is (a space in it presses a focused button; in a text field it is just a space, see kindOf),
 * and so do keys held down.
 */
export function gestureOf(action: unknown, text: unknown, every = false): 'enter' | 'space' | undefined {
  if (TYPING.has(action)) return typeof text !== 'string' ? undefined : /[\n\r]/.test(text) ? 'enter' : every && text.includes(' ') ? 'space' : undefined
  if (action !== 'key' && !(every && KEYING.has(action))) return undefined
  const k = keyNames(text)
  return k.some((x) => (every ? ENTER_KEY : ENTER).test(x)) ? 'enter' : k.some((x) => (every ? SPACE_KEY.test(x) : x === 'space')) ? 'space' : undefined
}

/** Could this call press a control nobody can ask about beforehand? Another key before Space or Enter (Tab, Escape, an arrow) may move the focus first, and a key given by number (36, 0x20, U0020) may be any key. */
export function blindPress(action: unknown, text: unknown): boolean {
  if (TYPING.has(action)) return typeof text === 'string' && /\t[^]*[ \n\r]/.test(text)
  if (!KEYING.has(action)) return false
  const k = keyNames(text)
  return k.some((x, i) => /^(\d{2,}|0x[\da-f]+|u[\da-f]{2,})$/.test(x) || ((ENTER_KEY.test(x) || SPACE_KEY.test(x)) && k.slice(0, i).some((y) => y && !MOD_KEY.test(y))))
}
/** What a click with this input does to the element it lands on: the click, and the Enter or Space typed after it. */
const clickGestures = (input: Record<string, unknown>): Gesture[] => { const g = gestureOf(input.action, input.text, input._every === true); return g ? ['click', g] : ['click'] }

// Runs in the page. Facts for the element at viewport (x, y), or for the focused element when x is null. '' = not the visible tab.
// `frames`: the focused text field of a same-site frame is reported as itself. Only for a space: Enter there stays "a frame, so ask", because what an editor holds must not decide it.
const FACTS = `((x, y, frames) => {
  if (document.visibilityState !== 'visible') return '';
  const TXT = /^(|text|search|email|url|tel|number|password)$/;
  const isEntry = (e) => e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && TXT.test(e.type)) || e.isContentEditable || e.getAttribute('role') === 'textbox';
  let el;
  if (x === null) {
    el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    for (let f = el; frames && f && f.tagName === 'IFRAME' && f.contentDocument; ) { f = f.contentDocument.activeElement; if (f && isEntry(f) && f.type !== 'password') { el = f; break } }
  }
  else { el = document.elementFromPoint(x, y); for (let s; el && el.shadowRoot && (s = el.shadowRoot.elementFromPoint(x, y)) && s !== el; ) el = s; }
  if (!el) return '';
  const control = el.closest('button, input, [role=button], summary') || el;
  const attr = (n) => control.getAttribute(n) || '';
  const inner = control === document.body || control === document.documentElement ? '' : control.innerText || ''; // the whole page's words say nothing about one click
  const own = [attr('aria-label'), attr('title'), attr('value'), inner].join('').trim();
  const up = (a) => a.parentElement || (a.getRootNode() || {}).host;
  let composerNear = false;
  for (let a = up(control), n = 0; a && n < 6 && a !== document.body && a !== document.documentElement && !composerNear; n++, a = up(a))
    composerNear = [...a.querySelectorAll('textarea, [contenteditable=""], [contenteditable=true], [role=textbox], input')].some((e) => e !== control && !control.contains(e) && (e.tagName !== 'INPUT' || TXT.test(e.type)));
  return JSON.stringify({
    tag: control.tagName, type: attr('type').toLowerCase(), role: attr('role').toLowerCase(),
    iframe: /^(IFRAME|FRAME|OBJECT|EMBED)$/.test(el.tagName),
    inForm: !!(control.form || control.closest('form, [role=form]')),
    composerNear, pointer: getComputedStyle(el).cursor === 'pointer' && !control.closest('a[href]'), entry: isEntry(el), named: own.length > 0,
    text: [attr('type'), attr('aria-label'), attr('title'), attr('value'), attr('name'), control.id, attr('data-testid'), inner].join(' ').slice(0, 200),
  });
})`

export const rank = (k?: Sensitive): number => (k === 'login' ? 3 : k === 'payment' ? 2 : k === 'send' ? 1 : 0)
/** The stricter of two verdicts. */
export const stricter = (a?: Sensitive, b?: Sensitive): Sensitive | undefined => (rank(b) > rank(a) ? b : a)

const ENTRY_ROLES = new Set(['text', 'entry', 'password text', 'spin button', 'terminal', 'document text'])
const BUTTON_ROLES = new Set(['push button', 'toggle button'])
const CLICK_ACTIONS = /^(click|press|activate|jump|toggle|select|open)$/

/** What the accessibility tree says about one native control, as the same Facts the page probe reports. Unknown roles are not buttons, but a control that can be pressed and has no name counts as a button (so it fails closed to `send`). */
export function factsFromNode(n: { role: string; name: string; states: string[]; actions: string[] }): Facts {
  const password = n.states.includes('password') || n.role === 'password text'
  const entry = ENTRY_ROLES.has(n.role) || n.states.includes('editable')
  const pressable = n.actions.some((a) => CLICK_ACTIONS.test(a.toLowerCase()))
  const button = BUTTON_ROLES.has(n.role) || (!entry && pressable && !n.name.trim())
  return { tag: button ? 'BUTTON' : entry ? 'INPUT' : 'DIV', type: password ? 'password' : '', role: n.role === 'link' ? 'link' : '', iframe: false, inForm: false, composerNear: false, pointer: false, entry, named: n.name.trim().length > 0, text: `${password ? 'password ' : ''}${n.name}`.slice(0, 200) }
}

/** The facts of the element a click lands on or Enter/Space acts on, for the box's accessibility tree. */
type NativeNode = { role: string; name: string; states: string[]; actions: string[] }
const nodeOf = (v: unknown): NativeNode | undefined => {
  if (!v || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  if (typeof r.role !== 'string' || typeof r.name !== 'string') return undefined
  const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [])
  return { role: r.role, name: r.name, states: strs(r.states), actions: strs(r.actions) }
}
/** A node found by a walk that hit its cap is only trusted when it is itself a leaf control (entry or button); an enclosing panel or frame says nothing about controls beyond the cap, so it is at least `send`. */
const withCap = (k: Sensitive | undefined, n: NativeNode, truncated: boolean): Sensitive | undefined => {
  if (!truncated) return k
  const f = factsFromNode(n)
  return f.entry || f.tag === 'BUTTON' ? k : stricter(k, 'send')
}
const inRect = (r: [number, number, number, number] | null, x: number, y: number): boolean => !!r && x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3]

/**
 * A click on a native window, judged from the tree. A numbered a11y element is judged from the look it came from; a coordinate that lands inside a window that has a tree
 * is asked of the box, and a box that cannot answer fails closed to `send`. A point in a window with no tree (or no window) is not seen: undefined.
 */
export async function nativeClickKind(sb: Pick<Sandbox, 'execArgv'>, id: string, input: Record<string, unknown>, ask: typeof helperCall = helperCall): Promise<Sensitive | undefined> {
  const gestures = clickGestures(input)
  const worst = (n: NativeNode): Sensitive | undefined => gestures.reduce<Sensitive | undefined>((acc, g) => stricter(acc, kindOf(factsFromNode(n), g)), undefined)
  const n = typeof input.element === 'number' ? a11yEntry(id, input.element) : undefined
  if (n) return worst(n)
  const c = input.coordinate
  if (!Array.isArray(c) || c.length !== 2 || !c.every((v) => typeof v === 'number' && Number.isInteger(v))) return undefined
  // The registry only narrows the question: a point inside windows that all have no tree is not asked; with no registry (turn start, before a look, a window opened since) the box is asked as both users.
  const here = lastWindows(id).filter((w) => inRect(w.rect, c[0] as number, c[1] as number))
  if (here.length > 0 && here.every((w) => !w.a11y)) return undefined
  const known = here.filter((w) => w.a11y)
  let argv: string[]
  try { argv = atArgs(c[0], c[1]) } catch { return 'send' }
  const users: A11yUser[] = known.length ? [...new Set(known.map((w) => w.user))] : ['bot', 'screen']
  let out: Sensitive | undefined
  for (const u of users) {
    const r = await ask(sb, id, u, argv, { timeoutSec: 10 })
    if (r.kind === 'missing') { if (known.length) out = stricter(out, 'send'); continue }
    if (r.kind !== 'ok') return 'send'
    const j = r.json as { a11y?: unknown; node?: unknown; truncated?: unknown }
    if (j.a11y !== true) { if (known.length) out = stricter(out, 'send'); continue }
    const node = nodeOf(j.node)
    out = stricter(out, node ? withCap(worst(node), node, j.truncated === true) : j.truncated === true ? 'send' : undefined) // a capped walk: a control may lie beyond it
  }
  return out
}

/** Enter or Space on the focused native control, judged from the tree of the focused window (the Bot's own apps). */
export async function nativeFocusKind(sb: Pick<Sandbox, 'execArgv'>, id: string, gesture: 'enter' | 'space', ask: typeof helperCall = helperCall): Promise<Sensitive | undefined> {
  const active = lastWindows(id).filter((w) => w.active && w.user === 'bot')
  if (active.length > 0 && active.every((w) => !w.a11y)) return undefined // a known window with no tree; with no registry the box is asked anyway
  const r = await ask(sb, id, 'bot', FOCUS_ARGS, { timeoutSec: 10 })
  if (r.kind === 'missing') return active.length ? 'send' : undefined
  if (r.kind !== 'ok') return 'send'
  const j = r.json as { a11y?: unknown; node?: unknown; truncated?: unknown }
  const node = j.a11y === true ? nodeOf(j.node) : undefined
  if (node) return withCap(kindOf(factsFromNode(node), gesture), node, j.truncated === true)
  return j.a11y === true && j.truncated === true ? 'send' : undefined
}

/** Is the focused native control a password field? 'unknown' when the box could not answer; 'clear' when there is no tree to ask or an old image. */
export async function nativePasswordGuard(sb: Pick<Sandbox, 'execArgv'>, id: string, ask: typeof helperCall = helperCall): Promise<'password' | 'clear' | 'unknown'> {
  if (!sb.execArgv) return 'clear'
  const r = await ask(sb, id, 'bot', FOCUS_ARGS, { timeoutSec: 10 })
  if (r.kind === 'missing') return 'clear'
  if (r.kind !== 'ok') return 'unknown'
  const j = r.json as { node?: unknown; truncated?: unknown }
  const node = nodeOf(j.node)
  if (node) return factsFromNode(node).type === 'password' ? 'password' : j.truncated === true ? 'unknown' : 'clear'
  return j.truncated === true ? 'unknown' : 'clear' // no focused node found but the walk hit its cap
}

/** Evaluate in every page target (flat sessions, as the page map does); only the visible tab answers. Throws when the browser can't be asked. */
async function inPages(cdp: CdpClient, expr: (origin: { x: number; y: number }) => string): Promise<string[]> {
  const listed = await cdp.send('Target.getTargets') as { targetInfos?: { targetId: string; type: string }[] }
  const out: string[] = []
  for (const page of (listed.targetInfos ?? []).filter((t) => t.type === 'page')) {
    const sid = await attach(cdp, page.targetId)
    if (!sid) throw new Error('could not attach to a page')
    await cdp.send('Browser.getWindowForTarget', {}, sid) // originOf swallows a failure and returns (0,0): a wrong element. Ask once uncaught so that fails closed.
    const r = await cdp.send('Runtime.evaluate', { expression: expr(await originOf(cdp, sid)), returnByValue: true }, sid) as { result?: { value?: unknown }; exceptionDetails?: unknown }
    if (r.exceptionDetails || typeof r.result?.value !== 'string') throw new Error('unreadable page answer')
    out.push(r.result.value)
  }
  return out
}

/** The strictest verdict over the pages that answered; an unparsable answer throws. */
const verdict = (answers: string[], gestures: Gesture[]): Sensitive | undefined => {
  let worst: Sensitive | undefined
  for (const a of answers) if (a) for (const g of gestures) { const k = kindOf(JSON.parse(a) as Facts, g); if (rank(k) > rank(worst)) worst = k }
  return worst
}

/** Click at screen pixels (minus the page's screen origin). Adds Enter when type_element's text has a newline. Fails closed ('send') once a live browser can't answer. */
export async function probeClick(cdp: CdpClient, input: Record<string, unknown>): Promise<Sensitive | undefined> {
  const c = input.coordinate
  if (!Array.isArray(c) || c.length !== 2 || !c.every((n) => typeof n === 'number' && Number.isInteger(n))) return undefined
  const gestures = clickGestures(input)
  try { return verdict(await inPages(cdp, (o) => `${FACTS}(${(c[0] as number) - o.x}, ${(c[1] as number) - o.y})`), gestures) } catch { return 'send' }
}

/** The focused element, for Enter or Space. `every`: see gestureOf; a space typed into an editor that lives in a frame is then a space like any other. */
export async function probeFocus(cdp: CdpClient, gesture: 'enter' | 'space', every = false): Promise<Sensitive | undefined> {
  try { return verdict(await inPages(cdp, () => `${FACTS}(null, null, ${every && gesture === 'space'})`), [gesture]) } catch { return 'send' }
}

/** No browser up, or no cdp, means not a web page: undefined, as before. Past that point a failure is the callback's to close. */
async function withCdp<T>(ctx: Ctx, id: string, f: (cdp: CdpClient) => Promise<T>): Promise<T | undefined> {
  let cdp: CdpClient | null
  try { cdp = await browserFor(ctx, id).cdp(id) } catch { return undefined }
  if (!cdp) return undefined
  try { return await f(cdp) } finally { cdp.close() }
}

/** The Bot's sandbox, or undefined when there is none to ask (never throws: a missing sandbox is "not a native window we can read"). */
const box = (ctx: Ctx, id: string): Sandbox | undefined => { try { return sandboxFor(ctx, id) } catch { return undefined } }

/** The web page's verdict and the accessibility tree's; the stricter wins. A numbered native element is judged from the tree alone. */
export async function clickTarget(ctx: Ctx, id: string, input: Record<string, unknown>): Promise<Sensitive | undefined> {
  const sb = box(ctx, id)
  if (sb && typeof input.element === 'number' && a11yEntry(id, input.element)) return nativeClickKind(sb, id, input)
  const web = await withCdp(ctx, id, (cdp) => probeClick(cdp, input))
  return stricter(web, sb ? await nativeClickKind(sb, id, input) : undefined)
}
export async function focusKind(ctx: Ctx, id: string, gesture: 'enter' | 'space', every = false): Promise<Sensitive | undefined> {
  const sb = box(ctx, id)
  const web = await withCdp(ctx, id, (cdp) => probeFocus(cdp, gesture, every))
  return stricter(web, sb ? await nativeFocusKind(sb, id, gesture) : undefined)
}

const FOCUSED_PASSWORD = '(() => { if (document.visibilityState !== "visible") return ""; let el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement; return el instanceof HTMLInputElement && el.type === "password" ? "1" : ""; })()'

/**
 * Before the Bot types: 'password' (a password field has focus), 'clear', or 'unknown' (a live browser could not answer, so it fails closed).
 * No browser up is 'clear': nothing on the screen is a web page.
 */
export async function passwordGuard(ctx: Ctx, id: string): Promise<'password' | 'clear' | 'unknown'> {
  const web = await webPasswordGuard(ctx, id)
  if (web === 'password') return web
  const sb = box(ctx, id)
  const native = sb ? await nativePasswordGuard(sb, id) : 'clear'
  return native === 'password' ? native : web === 'unknown' || native === 'unknown' ? 'unknown' : 'clear'
}
async function webPasswordGuard(ctx: Ctx, id: string): Promise<'password' | 'clear' | 'unknown'> {
  let cdp: CdpClient | null
  try { cdp = await browserFor(ctx, id).cdp(id) } catch { return 'unknown' } // cdp() returns null when no browser is up; a throw means a live browser could not answer
  if (!cdp) return 'clear'
  try { return (await inPages(cdp, () => FOCUSED_PASSWORD)).includes('1') ? 'password' : 'clear' } catch { return 'unknown' } finally { cdp.close() }
}

/** True when the focused element is a password field. False when the browser can't be asked. */
export async function passwordFocused(ctx: Ctx, id: string): Promise<boolean> {
  try {
    return (await withCdp(ctx, id, async (cdp) =>
      (await inPages(cdp, () => 'document.visibilityState === "visible" && document.activeElement instanceof HTMLInputElement && document.activeElement.type === "password" ? "1" : ""')).includes('1'))) === true
  } catch { return false }
}
