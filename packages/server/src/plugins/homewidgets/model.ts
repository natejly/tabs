// Agent-made Home Screen widgets. Design and vocabulary follow T3 Code's home widgets (MIT); the code is our own.
// A widget never runs code: the phone draws this fixed vocabulary.
export const MAX_WIDGETS = 50
const TONES = ['primary', 'secondary', 'accent', 'success', 'warning', 'danger'] as const
type Tone = (typeof TONES)[number]
export type Action = { type: 'url'; url: string } | { type: 'prompt'; text: string } | { type: 'runTask'; taskId: string }
export type Text = { type: 'text'; text: string; style?: 'title' | 'body' | 'caption' | 'metric'; tone?: Tone }
export type Gauge = { type: 'gauge'; label: string; value: number; valueText?: string; tone?: Tone }
export type Button = { type: 'button'; label: string; action: Action; tone?: Tone }
export type Item = { text: string; detail?: string; done?: boolean }
export type List = { type: 'list'; items: Item[]; toggleable?: boolean }
export type Counter = { type: 'counter'; label: string; value: number; step?: number; tone?: Tone }
export type Row = { type: 'row'; items: (Text | Gauge | Button)[] }
export type Element = Text | Gauge | List | Row | Button | Counter
export interface HomeWidget { id: string; title: string; elements: Element[]; agentId: string; sessionId?: string; createdAt: number; updatedAt: number }

const bad = (m: string): never => { throw new Error(m) }
const rec = (v: unknown, what: string): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : bad(`${what} must be an object`))
const text = (v: unknown, name: string, max = 200): string => {
  const s = typeof v === 'string' ? v.trim() : ''
  return s && s.length <= max ? s : bad(`"${name}" must be 1-${max} characters`)
}
const tone = (o: Record<string, unknown>): { tone?: Tone } => (o.tone === undefined ? {} : (TONES as readonly unknown[]).includes(o.tone) ? { tone: o.tone as Tone } : bad(`tone must be one of ${TONES.join(', ')}`))
const opt = (o: Record<string, unknown>, k: string, max = 200): Record<string, string> => (o[k] === undefined ? {} : { [k]: text(o[k], k, max) })

function action(v: unknown): Action {
  const a = rec(v, 'action')
  if (a.type === 'url') { const u = text(a.url, 'url', 2000); return /^https:\/\/\S+$/.test(u) ? { type: 'url', url: u } : bad('a url action needs an https:// link') }
  if (a.type === 'prompt') return { type: 'prompt', text: text(a.text, 'text') }
  if (a.type === 'runTask') return { type: 'runTask', taskId: text(a.taskId, 'taskId', 80) }
  return bad('action.type must be url, prompt or runTask')
}
const leaf = (v: unknown): Text | Gauge | Button => {
  const o = rec(v, 'element')
  if (o.type === 'text') return { type: 'text', text: text(o.text, 'text'), ...(o.style === undefined ? {} : ['title', 'body', 'caption', 'metric'].includes(o.style as string) ? { style: o.style as Text['style'] } : bad('bad text style')), ...tone(o) }
  if (o.type === 'gauge') {
    const n = o.value
    return { type: 'gauge', label: text(o.label, 'label'), value: typeof n === 'number' && n >= 0 && n <= 1 ? n : bad('gauge value must be 0 to 1'), ...opt(o, 'valueText'), ...tone(o) }
  }
  if (o.type === 'button') return { type: 'button', label: text(o.label, 'label', 40), action: action(o.action), ...tone(o) }
  return bad('a row holds only text, gauge and button')
}
function element(v: unknown): Element {
  const o = rec(v, 'element')
  if (o.type === 'list') {
    if (!Array.isArray(o.items) || o.items.length > 8) bad('a list holds up to 8 items')
    const items = (o.items as unknown[]).map((x): Item => { const i = rec(x, 'item'); return { text: text(i.text, 'text'), ...opt(i, 'detail'), ...(typeof i.done === 'boolean' ? { done: i.done } : {}) } })
    return { type: 'list', items, ...(o.toggleable === true ? { toggleable: true } : {}) }
  }
  if (o.type === 'counter') {
    const n = o.value, step = o.step
    if (!Number.isInteger(n)) bad('counter value must be a whole number')
    if (step !== undefined && !(Number.isInteger(step) && (step as number) > 0)) bad('counter step must be a positive whole number')
    return { type: 'counter', label: text(o.label, 'label'), value: n as number, ...(step === undefined ? {} : { step: step as number }), ...tone(o) }
  }
  if (o.type === 'row') {
    if (!Array.isArray(o.items) || o.items.length < 1 || o.items.length > 4) bad('a row holds 1-4 items')
    return { type: 'row', items: (o.items as unknown[]).map(leaf) }
  }
  return leaf(o)
}
/** What an agent writes: a title and 1-12 elements. Throws a message the agent can act on. */
export function parseContent(v: unknown): { title: string; elements: Element[] } {
  const o = rec(v, 'widget')
  if (!Array.isArray(o.elements) || o.elements.length < 1 || o.elements.length > 12) bad('"elements" must list 1-12 elements')
  return { title: text(o.title, 'title', 60), elements: (o.elements as unknown[]).map(element) }
}

const last = <T,>(a: T[], f: (x: T) => boolean): T | undefined => { for (let i = a.length - 1; i >= 0; i--) if (f(a[i]!)) return a[i] }
export interface Edits { items: { element: number; item: number; text: string; done: boolean }[]; counters: { element: number; label: string; value: number }[] }
/** Applies each tap whose element (and item) still has the text or label it was made on; the rest were moved or renamed by the agent and are skipped. */
export function applyEdits(elements: Element[], { items, counters }: Edits): { elements: Element[]; applied: number } {
  let applied = 0
  const next = elements.map((e, ei): Element => {
    if (e.type === 'list' && e.toggleable) {
      return { ...e, items: e.items.map((it, ii) => { const t = last(items, (x: Edits['items'][number]) => x.element === ei && x.item === ii && x.text === it.text); if (!t) return it; applied++; return { ...it, done: t.done } }) }
    }
    if (e.type === 'counter') { const t = last(counters, (x: Edits['counters'][number]) => x.element === ei && x.label === e.label); if (!t) return e; applied++; return { ...e, value: t.value } }
    return e
  })
  return { elements: next, applied }
}
