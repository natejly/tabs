// Live style tweaks in the annotation editor (P91, browser-preview-38): the owner edits a picked element's look on the page and each change reaches the Bot as property, previous value, new value.
// Pure and Electron-free so tests load it directly. Values are checked here (the renderer asks, main applies only what passes) so a value can never carry a url(), a second declaration or a script.

export type StyleKind = 'length' | 'lengths' | 'number' | 'color' | 'weight' | 'family'
export interface StyleProp { prop: string; label: string; kind: StyleKind; group: 'Text' | 'Color' | 'Box' | 'Spacing' }
export const STYLE_PROPS: readonly StyleProp[] = [
  { prop: 'font-family', label: 'Font', kind: 'family', group: 'Text' },
  { prop: 'font-size', label: 'Size', kind: 'length', group: 'Text' },
  { prop: 'font-weight', label: 'Weight', kind: 'weight', group: 'Text' },
  { prop: 'line-height', label: 'Line height', kind: 'length', group: 'Text' },
  { prop: 'color', label: 'Text color', kind: 'color', group: 'Color' },
  { prop: 'background-color', label: 'Background', kind: 'color', group: 'Color' },
  { prop: 'border-color', label: 'Border color', kind: 'color', group: 'Color' },
  { prop: 'opacity', label: 'Opacity', kind: 'number', group: 'Color' },
  { prop: 'border-radius', label: 'Radius', kind: 'lengths', group: 'Box' },
  { prop: 'border-width', label: 'Border width', kind: 'lengths', group: 'Box' },
  { prop: 'width', label: 'Width', kind: 'length', group: 'Box' },
  { prop: 'height', label: 'Height', kind: 'length', group: 'Box' },
  { prop: 'padding', label: 'Padding', kind: 'lengths', group: 'Spacing' },
  { prop: 'margin', label: 'Margin', kind: 'lengths', group: 'Spacing' },
  { prop: 'gap', label: 'Gap', kind: 'lengths', group: 'Spacing' },
]
export const STYLE_PROP_NAMES: readonly string[] = STYLE_PROPS.map((p) => p.prop)
export const FONT_FAMILIES = ['system-ui', 'sans-serif', 'serif', 'monospace', 'cursive'] as const
export const FONT_WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'] as const
export const STYLE_MAX = { changes: 40, value: 100, selector: 200 } as const

export interface StyleChange { selector: string; property: string; previous: string; value: string }

const LEN = '-?\\d{1,5}(?:\\.\\d{1,3})?(?:px|em|rem|%)?'
const LEN_RE = new RegExp(`^${LEN}$`), LENS_RE = new RegExp(`^${LEN}(?: ${LEN}){0,3}$`)
const COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}(?:\.\d+)?\s*,\s*\d{1,3}(?:\.\d+)?\s*,\s*\d{1,3}(?:\.\d+)?\s*(?:,\s*\d?\.?\d+\s*)?\)|transparent)$/i

/** The value to apply for `prop`, or null when it is not an allowed property or the value does not fit its kind. */
export function cleanStyleValue(prop: string, raw: unknown): string | null {
  const p = STYLE_PROPS.find((x) => x.prop === prop)
  if (!p || typeof raw !== 'string') return null
  const v = raw.trim()
  if (!v || v.length > STYLE_MAX.value) return null
  switch (p.kind) {
    case 'length': return LEN_RE.test(v) ? v : null
    case 'lengths': return LENS_RE.test(v) ? v : null
    case 'number': return /^(?:0|1|0?\.\d{1,3}|1\.0{1,3})$/.test(v) ? v : null
    case 'color': return COLOR_RE.test(v) ? v : null
    case 'weight': return (FONT_WEIGHTS as readonly string[]).includes(v) ? v : null
    case 'family': return (FONT_FAMILIES as readonly string[]).includes(v) ? v : null
  }
}

/** `rgb(10, 20, 30)` (a computed colour) as `#0a141e` for a colour input; null for transparent or anything else. */
export function rgbToHex(c: string): string | null {
  const m = /^rgba?\(\s*(\d{1,3})\D+(\d{1,3})\D+(\d{1,3})(?:\D+([\d.]+))?\s*\)$/.exec(c.trim())
  if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return null
  return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}`
}

/** Fold one more edit into the list: one entry per element and property, keeping the first previous value; an edit back to the starting value drops the entry. */
export function recordChange(list: readonly StyleChange[], c: StyleChange): StyleChange[] {
  const i = list.findIndex((x) => x.selector === c.selector && x.property === c.property)
  const previous = i >= 0 ? list[i]!.previous : c.previous
  const rest = list.filter((_, j) => j !== i)
  return previous === c.value ? rest : [...rest.slice(0, STYLE_MAX.changes - 1), { ...c, previous }]
}

/** Aspect lock: the other side for a new width (or height), keeping the ratio of the old pair. */
export const lockedSide = (oldThis: number, oldOther: number, next: number): number => (oldThis > 0 ? Math.round((oldOther * next) / oldThis * 100) / 100 : oldOther)

/** The lines that go into the attachment file. */
export const styleChangeLines = (cs: readonly StyleChange[]): string[] => cs.slice(0, STYLE_MAX.changes).map((c) => `Style change on ${c.selector}: ${c.property} was ${c.previous || '(unset)'}, now ${c.value}`)

/**
 * Runs in the page in an ISOLATED world. `mode` read: the computed value of each allowed property. set: applies one checked value inline and remembers the inline value it replaced.
 * revert: puts every remembered inline value back. Returns plain strings only; the selector and value are checked by the caller.
 */
export const styleJs = (mode: 'read' | 'set' | 'revert', selector: string, prop: string, value: string): string => `(() => {
  const M = (globalThis.__tabsTweak = globalThis.__tabsTweak || new Map());
  if (${JSON.stringify(mode)} === 'revert') { M.forEach((o, el) => { for (const k in o) { if (o[k] === '') el.style.removeProperty(k); else el.style.setProperty(k, o[k]); } }); M.clear(); return { values: {} }; }
  let el = null; try { el = document.querySelector(${JSON.stringify(selector)}); } catch (e) {}
  if (!el || el.nodeType !== 1) return null;
  const read = () => { const cs = getComputedStyle(el), v = {}; for (const k of ${JSON.stringify(STYLE_PROP_NAMES)}) v[k] = String(cs.getPropertyValue(k)).slice(0, 100); return v; };
  if (${JSON.stringify(mode)} === 'read') return { values: read() };
  const previous = getComputedStyle(el).getPropertyValue(${JSON.stringify(prop)});
  let o = M.get(el); if (!o) { o = {}; M.set(el, o); }
  if (!(${JSON.stringify(prop)} in o)) o[${JSON.stringify(prop)}] = el.style.getPropertyValue(${JSON.stringify(prop)});
  el.style.setProperty(${JSON.stringify(prop)}, ${JSON.stringify(value)});
  return { values: read(), previous: String(previous).slice(0, 100) };
})()`
