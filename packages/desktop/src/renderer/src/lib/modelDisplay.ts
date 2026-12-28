/** Parts of an id that are not simply capitalized. */
const WORDS: Record<string, string> = { gpt: 'GPT', oss: 'OSS', glm: 'GLM', vl: 'VL', it: 'IT', moe: 'MoE', gguf: 'GGUF', awq: 'AWQ', mlx: 'MLX', deepseek: 'DeepSeek', minimax: 'MiniMax', openai: 'OpenAI', opusplan: 'Opus Plan' }
const word = (w: string): string =>
  WORDS[w.toLowerCase()] ?? (/^(\d+x)?a?\d+(\.\d+)?[bkm]$/i.test(w) || /^i?q\d/i.test(w) ? w.toUpperCase().replace('X', 'x') // a size (480b, a35b, 8x7b) or a quantization (q4_k_m)
    : /^v?\d+p\d+$/i.test(w) ? w.replace(/p/i, '.').toUpperCase() // Fireworks writes 3.2 as 3p2
    : w[0]!.toUpperCase() + w.slice(1))
const words = (s: string): string => s.split(/[-:\s]+/).flatMap((w) => (/^i?q\d/i.test(w) ? [w] : w.split('_'))).filter(Boolean).map(word).join(' ').replace(/^GPT (?=\d|OSS)/, 'GPT-')

const tail = (id: string): string => id.replace(/\/+$/, '').split('/').pop() || id
const file = (s: string): string => s.replace(/\.gguf$/i, '').replace(/-0*1-of-\d+$/, '')
/** "fireworks:accounts/x/models/y" without its provider. A bare "qwen3:30b" or "mistral:latest" has a tag there, not a name. */
const own = (id: string): string => id.replace(/^[\w.-]+:(?=[a-z/])(?!(?:latest|cloud|free|thinking)$)/i, '')

/** A Claude id as Anthropic, Bedrock, Vertex, Cursor and the routers write it, versions either side of the family ("claude-opus-5-5", "claude-3.5-haiku", "us.anthropic.claude-opus-5-5-v1:0"). What only mentions a family is not one ("qwen3-14b-claude-4.5-opus-distill"). */
const CLAUDE = /^(?:[a-z]{2,6}\.)?(?:anthropic\.)?(claude-)?(?:(fable|mythos|opus|sonnet|haiku)(?:-(\d{1,2})(?:[-.](\d{1,2}))?(?![\d.]))?|(\d{1,2})(?:[-.](\d{1,2}))?-(opus|sonnet|haiku))(?=$|[-@:[])(.*)$/i
function claude(id: string): string | undefined {
  const m = CLAUDE.exec(id)
  if (!m) return undefined
  const major = m[3] ?? m[5], minor = m[4] ?? m[6], fam = (m[2] ?? m[7])!, long = /\[1m\]$/i.test(id)
  const rest = m[8]!.replace(/\[1m\]$/i, '').replace(/[-@]v\d+(:\d+)?$/i, '').replace(/[-@]\d{8}(?=$|[-@:])/, '').replace(/[-@]v\d+(:\d+)?$/i, '').replace(/-latest$/i, '') // a date and a revision are no part of the name
  if (!m[1] && !major && rest) return undefined // "opus-mt-en-de" is a translation model
  return [fam[0]!.toUpperCase() + fam.slice(1).toLowerCase(), major && `${major}${minor ? `.${minor}` : ''}`, rest && words(rest), long && '(1M)'].filter(Boolean).join(' ')
}

/** A model id (no provider before it) in words: "claude-opus-5-5" -> "Opus 5.5", "gpt-5.1-codex-max" -> "GPT-5.1 Codex Max". Never empty. */
export function idName(id: string): string {
  const s = file(tail(id))
  return claude(s) ?? (words(s.replace(/:latest$/i, '')) || id)
}

/** Is the label only the id again (whole, or without its provider, folders and file ending)? */
export const unnamed = (id: string, label: string): boolean => [id, own(id)].some((x) => x === label || tail(x) === label || file(tail(x)) === label)
/** "Opus" for claude-opus-5-6: the id says more. */
const vague = (label: string): boolean => /^(?:claude\s+)?(?:fable|mythos|opus|sonnet|haiku)$/i.test(label.trim())
const noBrand = (label: string): string => label.replace(/^Claude\s+/i, '')

/** One friendly name for a coding engine's model, whose id has no provider before it: the listed name (a leading "Claude " dropped, the logo says it), else the id in words. */
export function codeModel(id: string, label?: string): string {
  const said = idName(id)
  return label && !unnamed(id, label) && !(vague(label) && /\d/.test(said)) ? noBrand(label) : said
}
/** The same for a chat model ("provider:id"). Never a raw id. */
export const modelDisplay = (id: string, label?: string): string => codeModel(own(id), label === id ? undefined : label)

/** A listed name as it is, or the id in words when the provider gave no name. */
export const listedName = (id: string, label: string): string => (unnamed(id, label) ? idName(own(id)) : label)

/** The names of one list, by id. Of two models that would read the same, one with only an id has it beside its name, and two with names go back to those. `is`: the model a row stands for, when its id is a short name. */
export function namesOf<T extends { id: string; label: string }>(rows: readonly T[], name: (r: T) => string, is: (r: T) => string = (r) => r.id): Map<string, string> {
  const all = rows.map((r) => ({ r, nice: name(r), bare: unnamed(r.id, r.label) }))
  return new Map(all.map((a) => {
    const others = all.filter((b) => b.nice === a.nice && is(b.r) !== is(a.r))
    if (!others.length || (!a.bare && others.every((b) => b.bare))) return [a.r.id, a.nice]
    return [a.r.id, !a.bare && !vague(a.r.label) && others.every((b) => b.r.label !== a.r.label) ? a.r.label : `${a.nice} (${own(a.r.id)})`]
  }))
}
