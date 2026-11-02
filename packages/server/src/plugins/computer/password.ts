import type { Ctx } from '../../ctx.js'
import { browserFor } from './browser.js'
import { SEND_VERBS } from '../chromectl/policy.js'

export type Sensitive = 'login' | 'payment' | 'send'

/** What a control's label is, from the visible words. Unknown text is not sensitive. */
export function classifyControl(text: string): Sensitive | undefined {
  const t = text.toLowerCase()
  if (/\b(log ?in|sign ?in|login|password)\b/.test(t)) return 'login'
  if (/\b(pay|payment|checkout|purchase|buy|order|place order|subscribe|transfer|donate)\b/.test(t)) return 'payment'
  if (SEND_VERBS.test(t)) return 'send'
  return undefined
}

async function evalBool(ctx: Ctx, id: string, expression: string): Promise<string> {
  const cdp = await browserFor(ctx, id).cdp(id)
  if (!cdp) return ''
  try {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true }) as { result?: { value?: unknown } }
    return typeof r.result?.value === 'string' ? r.result.value : r.result?.value === true ? '1' : ''
  } finally { cdp.close() }
}

/** True when the focused element is a password field. False when the browser can't be asked. */
export async function passwordFocused(ctx: Ctx, id: string): Promise<boolean> {
  try {
    return (await evalBool(ctx, id, 'document.activeElement instanceof HTMLInputElement && document.activeElement.type==="password" ? "1" : ""')) === '1'
  } catch { return false }
}

/** The control under a click, when the browser can see it. Coordinates must already be integers. */
export async function clickTarget(ctx: Ctx, id: string, input: Record<string, unknown>): Promise<Sensitive | undefined> {
  const c = input.coordinate
  if (!Array.isArray(c) || c.length !== 2 || !c.every((n) => typeof n === 'number' && Number.isInteger(n))) return undefined
  const [x, y] = c as [number, number]
  try {
    const text = await evalBool(ctx, id,
      `(() => { const el = document.elementFromPoint(${x}, ${y}); if (!el) return ''; const s = ((el.getAttribute('type')||'')+' '+(el.getAttribute('aria-label')||'')+' '+(el.innerText||'')).slice(0, 120); return s; })()`)
    return classifyControl(text)
  } catch { return undefined }
}
