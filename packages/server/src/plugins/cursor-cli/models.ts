export interface Listed { id: string; label: string; isDefault?: boolean }
export const FALLBACK_MODELS: Listed[] = [{ id: 'auto', label: 'Auto' }]

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g
/** The ids `cursor-agent models` (or `--list-models`) prints, read defensively: a JSON list, or lines like `gpt-5 - GPT-5 (default)`. Prose lines and headers are skipped. Empty = nothing recognised. */
export function parseModels(text: string): Listed[] {
  const t = text.replace(ANSI, '').trim()
  if (!t) return []
  const seen = new Set<string>()
  const out: Listed[] = []
  const add = (id: string, label: string | undefined, isDefault: boolean): void => {
    if (!/^[a-z0-9][\w.:/-]{0,79}$/i.test(id) || seen.has(id)) return
    seen.add(id)
    out.push({ id, label: label?.trim() || id, ...(isDefault ? { isDefault: true } : {}) })
  }
  try {
    const j: unknown = JSON.parse(t)
    const list = Array.isArray(j) ? j : j && typeof j === 'object' && Array.isArray((j as { models?: unknown }).models) ? (j as { models: unknown[] }).models : undefined
    if (list) {
      for (const m of list) {
        if (typeof m === 'string') add(m, undefined, false)
        else if (m && typeof m === 'object') { const o = m as Record<string, unknown>; const id = String(o.id ?? o.name ?? ''); add(id, typeof o.label === 'string' ? o.label : typeof o.displayName === 'string' ? o.displayName : undefined, o.isDefault === true || o.default === true) }
      }
      return out
    }
  } catch { /* plain text */ }
  for (const raw of t.split('\n')) {
    const m = /^[\s*•>-]*([A-Za-z0-9][\w.:/-]*)(?:\s*(?:[-–—:]\s+|\s{2,})(.+))?\s*$/.exec(raw)
    if (!m) continue
    const id = m[1]!
    if (!(/[-.\d]/.test(id) || id === 'auto') || /:$/.test(id)) continue // a plain English first word is a header or a tip, not an id
    const rest = m[2] ?? ''
    const flag = /\((?:[^)]*\b)?(default|current)\b[^)]*\)/i.test(rest)
    add(id, rest.replace(/\s*\([^)]*\)\s*$/, ''), flag)
  }
  return out
}

/** Provider-prefixed ids and Claude aliases belong to another engine; Cursor runs its own ids. */
const FOREIGN = /^(anthropic|openai|google|claude-cli|local|openrouter|xai|mistral)[:/]|^(opus|sonnet|haiku|fable|best|default)(\[1m\])?$|^claude-(opus|sonnet|haiku|fable)/i

/**
 * The model for a session: the wanted one when the CLI lists it, else the CLI's own default (undefined = let Cursor choose). A `cursor:` prefix is stripped; another provider's id or a Claude alias
 * falls through. With no list yet (the CLI was not asked) a plain id is passed as given. `auto` is the default, so it passes nothing.
 */
export function matchCursorModel(listed: Listed[], want: string | undefined): { model?: string; wanted?: string; fromBot: boolean } {
  const w = want?.trim().replace(/^cursor(-cli)?:/i, '')
  if (!w) return { fromBot: false }
  if (w === 'auto') return { wanted: w, fromBot: true }
  const real = listed.filter((m) => m.id !== 'auto')
  const hit = real.find((m) => m.id === w) // the CLI's own list wins: Cursor lists some Claude and GPT models under ids of its own
  if (hit) return { model: hit.id, wanted: w, fromBot: true }
  if (FOREIGN.test(w)) return { wanted: w, fromBot: false }
  if (!real.length) return /^[\w.:/-]{1,80}$/.test(w) ? { model: w, wanted: w, fromBot: true } : { wanted: w, fromBot: false }
  return { wanted: w, fromBot: false }
}
