import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { uid } from '../../util.js'
import { siteOf } from './policy.js'

export interface BrowseStep { id: string; text: string; state: 'done' | 'current' | 'error' }
export interface BotBrowsing { held: boolean; at: number; steps: BrowseStep[] }
export const RING = 8
export const HELD = 'The owner has the wheel in Chrome. Wait, do not retry; they will hand it back.'

/** Page-derived text is data: one line, bounded, no markup. */
const oneLine = (s: unknown, n = 120): string => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)

/** Plain-words step for a chrome tool call. Only a host and the clicked control's label (both bounded page data) ever appear. */
export function stepText(action: unknown, input: Record<string, unknown> = {}): string {
  const host = typeof input.url === 'string' && /^https?:\/\//i.test(input.url) ? siteOf(input.url) : undefined
  const site = typeof input._site === 'string' && input._site ? input._site : undefined
  switch (action) {
    case 'navigate': return `Opened ${host ?? 'a page'}`
    case 'tab_new': return host ? `Opened ${host} in a new tab` : 'Opened a new tab'
    case 'read_page': case 'get_text': case 'find': return `Reading ${site ?? 'the page'}`
    case 'click': { const t = oneLine(input._target, 60); return t ? `Clicked ${t}` : 'Clicked a button' }
    case 'type': return 'Typing into the page'
    case 'fill': return 'Filling in a form'
    case 'key': return 'Pressed a key'
    case 'scroll': return 'Scrolled the page'
    case 'hover': { const t = oneLine(input._target, 60); return t ? `Hovered over ${t}` : 'Hovered over an element' }
    case 'select': { const t = oneLine(input._target, 60); return t ? `Chose an option in ${t}` : 'Chose an option' }
    case 'drag': return 'Dragged an element'
    case 'upload': return `Uploaded a file${site ? ` to ${site}` : ''}`
    case 'wait_for': return 'Waiting for the page'
    case 'dialog': return 'Answered a page dialog'
    case 'console': return 'Read the page console'
    case 'status': return 'Checked the tab'
    case 'resize': return 'Resized the page'
    case 'appearance': return 'Changed the page colours'
    case 'screenshot': return 'Took a screenshot'
    case 'recording_start': return 'Started recording the tab'
    case 'recording_stop': return 'Stopped recording the tab'
    case 'tab_close': return 'Closed a tab'
    case 'tab_switch': return 'Switched tabs'
    case 'tabs_list': return 'Checked the open tabs'
    case 'downloads': return 'Checked the saved downloads'
    case 'handoff': return 'Waiting for you to finish signing in'
    case 'request_login': return 'Asking to use your login'
    default: return 'Working in Chrome'
  }
}

/** In-memory per Bot (a server restart forgets it). */
export class Browsing {
  private bots = new Map<string, BotBrowsing>()
  onChange?: () => void
  private rec(id: string): BotBrowsing { let r = this.bots.get(id); if (!r) this.bots.set(id, (r = { held: false, at: Date.now(), steps: [] })); return r }
  isHeld = (id: string | undefined): boolean => !!id && !!this.bots.get(id)?.held
  /** Start a step; the returned fn settles it. No agentId records nothing. */
  begin(agentId: string | undefined, text: string): (state: 'done' | 'error') => void {
    if (!agentId) return () => {}
    const r = this.rec(agentId)
    for (const s of r.steps) if (s.state === 'current') s.state = 'done'
    const step: BrowseStep = { id: uid(), text, state: 'current' }
    r.steps.push(step)
    if (r.steps.length > RING) r.steps.splice(0, r.steps.length - RING)
    r.at = Date.now()
    this.onChange?.()
    return (state) => { if (step.state === 'current') { step.state = state; r.at = Date.now(); this.onChange?.() } }
  }
  setHeld(id: string, on: boolean): void { const r = this.rec(id); if (r.held === on) return; r.held = on; r.at = Date.now(); this.onChange?.() }
  clearHolds(): number { let n = 0; for (const r of this.bots.values()) if (r.held) { r.held = false; n++ } if (n) this.onChange?.(); return n }
  /** What the extension gets: only Bots with steps or a hold. */
  snapshot(): Record<string, BotBrowsing> {
    return Object.fromEntries([...this.bots].filter(([, r]) => r.held || r.steps.length).map(([id, r]) => [id, { held: r.held, at: r.at, steps: r.steps.map((s) => ({ ...s })) }]))
  }
}
const all = new CtxWeakMap<Browsing>()
export const browsingFor = (ctx: Ctx): Browsing => all.get(ctx) ?? all.set(ctx, new Browsing()).get(ctx)!
