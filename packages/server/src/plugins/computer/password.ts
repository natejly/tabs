import type { Ctx } from '../../ctx.js'
import { boxBrowserFor as browserFor } from './browser.js'
import type { CdpClient } from './cdp.js'
import { attach, originOf } from './pagemap.js'
import { SEND_VERBS } from '../boathouse-browser/policy.js'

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

/** Enter or Space as the model's key/type text would press it. */
export function gestureOf(action: unknown, text: unknown): 'enter' | 'space' | undefined {
  const t = typeof text === 'string' ? text : ''
  if (action === 'type' || action === 'type_element') return /[\n\r]/.test(t) ? 'enter' : undefined
  if (action !== 'key') return undefined
  const k = t.toLowerCase().split(/[\s+]+/)
  return k.some((x) => x === 'return' || x === 'enter' || x === 'kp_enter') ? 'enter' : k.includes('space') ? 'space' : undefined
}

// Runs in the page. Facts for the element at viewport (x, y), or for the focused element when x is null. '' = not the visible tab.
const FACTS = `((x, y) => {
  if (document.visibilityState !== 'visible') return '';
  let el;
  if (x === null) { el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement; }
  else { el = document.elementFromPoint(x, y); for (let s; el && el.shadowRoot && (s = el.shadowRoot.elementFromPoint(x, y)) && s !== el; ) el = s; }
  if (!el) return '';
  const TXT = /^(|text|search|email|url|tel|number|password)$/;
  const control = el.closest('button, input, [role=button], summary') || el;
  const attr = (n) => control.getAttribute(n) || '';
  const inner = control === document.body || control === document.documentElement ? '' : control.innerText || ''; // the whole page's words say nothing about one click
  const own = [attr('aria-label'), attr('title'), attr('value'), inner].join('').trim();
  const isEntry = (e) => e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && TXT.test(e.type)) || e.isContentEditable || e.getAttribute('role') === 'textbox';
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

const rank = (k?: Sensitive): number => (k === 'login' ? 3 : k === 'payment' ? 2 : k === 'send' ? 1 : 0)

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
  const gestures: Gesture[] = gestureOf(input.action, input.text) ? ['click', 'enter'] : ['click']
  try { return verdict(await inPages(cdp, (o) => `${FACTS}(${(c[0] as number) - o.x}, ${(c[1] as number) - o.y})`), gestures) } catch { return 'send' }
}

/** The focused element, for Enter or Space. */
export async function probeFocus(cdp: CdpClient, gesture: 'enter' | 'space'): Promise<Sensitive | undefined> {
  try { return verdict(await inPages(cdp, () => `${FACTS}(null)`), [gesture]) } catch { return 'send' }
}

/** No browser up, or no cdp, means not a web page: undefined, as before. Past that point a failure is the callback's to close. */
async function withCdp<T>(ctx: Ctx, id: string, f: (cdp: CdpClient) => Promise<T>): Promise<T | undefined> {
  let cdp: CdpClient | null
  try { cdp = await browserFor(ctx, id).cdp(id) } catch { return undefined }
  if (!cdp) return undefined
  try { return await f(cdp) } finally { cdp.close() }
}

export const clickTarget = (ctx: Ctx, id: string, input: Record<string, unknown>) => withCdp(ctx, id, (cdp) => probeClick(cdp, input))
export const focusKind = (ctx: Ctx, id: string, gesture: 'enter' | 'space') => withCdp(ctx, id, (cdp) => probeFocus(cdp, gesture))

const FOCUSED_PASSWORD = '(() => { if (document.visibilityState !== "visible") return ""; let el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement; return el instanceof HTMLInputElement && el.type === "password" ? "1" : ""; })()'

/**
 * Before the Bot types: 'password' (a password field has focus), 'clear', or 'unknown' (a live browser could not answer, so it fails closed).
 * No browser up is 'clear': nothing on the screen is a web page.
 */
export async function passwordGuard(ctx: Ctx, id: string): Promise<'password' | 'clear' | 'unknown'> {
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
