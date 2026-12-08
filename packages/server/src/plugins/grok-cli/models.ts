export interface Listed { id: string; label: string; isDefault?: boolean }
/** Nothing recognised: grok's own pointer to its default model. */
export const FALLBACK_MODELS: Listed[] = [{ id: 'default', label: 'Default' }]

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g
const ID = /^[A-Za-z0-9][\w.:/#-]{0,79}$/

/**
 * The models `grok models` prints:
 *
 *     You are logged in with cursor.com.
 *     Default model: grok-4.7
 *     Available models:
 *       - default
 *       * grok-4.7 (default)
 *       - grok-4.6
 *
 * A `* id` or an `id (default)` line is the default; `Default model: id` names it too. Prose and headers are skipped. `default` (grok's pointer to its default) is listed as "Default".
 * Empty = nothing recognised; a list that is only the `Default model:` line gives that one model.
 */
export function parseModels(text: string): Listed[] {
  const out: Listed[] = []
  const add = (id: string, isDefault: boolean): void => {
    if (!ID.test(id)) return
    const at = out.findIndex((m) => m.id === id)
    if (at >= 0) { if (isDefault && !out[at]!.isDefault) out[at] = { ...out[at]!, isDefault: true }; return }
    out.push({ id, label: id === 'default' ? 'Default' : id, ...(isDefault ? { isDefault: true } : {}) })
  }
  let named: string | undefined
  for (const raw of text.replace(ANSI, '').split('\n')) {
    const h = /^\s*default model\s*:\s*(\S+)\s*$/i.exec(raw)
    if (h) { named = h[1]; continue }
    const m = /^\s*([*•-])\s+(\S+)(?:\s+\(([^)]*)\))?\s*$/.exec(raw)
    if (!m) continue
    add(m[2]!, m[1] === '*' || /\bdefault\b/i.test(m[3] ?? ''))
  }
  if (named && ID.test(named) && named !== 'default') {
    const at = out.findIndex((x) => x.id === named)
    if (at >= 0) out[at] = { ...out[at]!, isDefault: true }
    else if (!out.length) out.push({ id: named, label: named, isDefault: true })
  }
  return out
}

/** Another provider's id (`anthropic:`, `openai:`, `claude-cli:`, `cursor:` ...) and Claude's aliases belong to another engine; grok runs its own list. */
const FOREIGN = /^(anthropic|openai|google|claude-cli|claude-code|cursor|cursor-cli|codex|local|openrouter|xai|mistral)[:/]|^(opus|sonnet|haiku|fable|best)(\[1m\])?$/i

/**
 * The model for a session: the wanted one when `grok models` lists it, else grok's own default (undefined = pass no `--model`). A `grok:` prefix is stripped; another provider's id or a Claude alias falls through,
 * and so does an id grok does not list (a Cursor id such as `grok-4.7-high` is not one of grok's). `default` is grok's own pointer: nothing is passed.
 */
export function matchGrokModel(listed: Listed[], want: string | undefined): { model?: string; wanted?: string; fromBot: boolean } {
  const w = want?.trim().replace(/^grok(-cli)?:/i, '')
  if (!w) return { fromBot: false }
  if (w === 'default') return { wanted: w, fromBot: true }
  if (FOREIGN.test(w)) return { wanted: w, fromBot: false }
  const hit = listed.find((m) => m.id === w && m.id !== 'default')
  if (hit) return { model: hit.id, wanted: w, fromBot: true }
  return { wanted: w, fromBot: false }
}
