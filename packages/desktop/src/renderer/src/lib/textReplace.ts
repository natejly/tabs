/** System Text Replacement (System Settings > Keyboard > Text Replacements) in the composer and in prose fields that opt in with data-text-replace. Chromium text fields are not NSTextViews, so the OS never applies them (LIMITS L-03). */
export interface Replacement { on?: number; replace?: string; with?: string }
const DELIMS = new Set([' ', '.', ',', '!', '?', ';', ':', '\n'])

/** The word before the caret when `typed` (the delimiter just inserted) closes it, and what replaces it; null when nothing matches. `caret` is the index after the delimiter. */
export function replacementAt(value: string, caret: number, typed: string, items: readonly Replacement[]): { from: number; to: number; text: string } | null {
  if (!DELIMS.has(typed) || caret < 2) return null
  const end = caret - 1
  let from = end
  while (from > 0 && !/\s/.test(value[from - 1]!)) from--
  const word = value.slice(from, end)
  if (!word) return null
  const hit = items.find((r) => r.on !== 0 && r.replace === word && typeof r.with === 'string')
  return hit ? { from, to: end, text: hit.with! } : null
}

let items: Replacement[] = []
let installed = false
const FIELD = 'textarea[aria-label="Message"], [data-text-replace]'
/** Reads the owner's replacements once and watches input in opted-in fields. Code, path, URL and search fields never carry the attribute. Undo keeps working: the swap is an insertText edit. */
export function installTextReplace(load: () => Promise<Replacement[]>): void {
  if (installed) return
  installed = true
  void load().then((l) => { items = l.filter((r) => typeof r.replace === 'string' && typeof r.with === 'string') }).catch(() => undefined)
  document.addEventListener('input', (e) => {
    const t = e.target as (HTMLTextAreaElement | HTMLInputElement) | null, ie = e as InputEvent
    if (!items.length || !t?.matches?.(FIELD) || ie.inputType !== 'insertText' || !ie.data || t.selectionStart !== t.selectionEnd) return
    const r = replacementAt(t.value, t.selectionStart ?? 0, ie.data, items)
    if (!r) return
    const caret = t.selectionStart ?? 0
    t.setSelectionRange(r.from, r.to)
    document.execCommand('insertText', false, r.text)
    t.setSelectionRange(r.from + r.text.length + (caret - r.to), r.from + r.text.length + (caret - r.to))
  })
}
