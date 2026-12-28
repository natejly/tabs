/** Parts of an id that are not simply capitalized. */
const WORDS: Record<string, string> = { gpt: 'GPT', oss: 'OSS', glm: 'GLM', vl: 'VL', it: 'IT', moe: 'MoE', deepseek: 'DeepSeek', minimax: 'MiniMax', openai: 'OpenAI' }
const word = (w: string): string =>
  WORDS[w.toLowerCase()] ?? (/^(\d+x)?a?\d+(\.\d+)?[bkm]$/i.test(w) ? w.toUpperCase().replace('X', 'x') // a size: 480b, a35b, 8x7b
    : /^v?\d+p\d+$/i.test(w) ? w.replace(/p/i, '.').toUpperCase() // Fireworks writes 3.2 as 3p2
    : w[0]!.toUpperCase() + w.slice(1))

/** The id without its provider ("fireworks:accounts/x/models/y" -> "y"). What follows a colon is a name only when it starts with a letter: "qwen3:30b" and "...-v1:0" are one name with a tag. */
const bareId = (id: string): string => id.replace(/^[\w.-]+:(?=[a-z])/i, '').split('/').pop()!

/** One friendly model name for every composer. Catalog label first (a leading "Claude " dropped, the provider is on the rail), else the id in words: "anthropic:claude-opus-5-5" -> "Opus 5.5", "gpt-5.1-codex-max" -> "GPT-5.1 Codex Max". Never a raw id. */
export function modelDisplay(id: string, catalogLabel?: string): string {
  const bare = bareId(id)
  if (catalogLabel && catalogLabel !== id && catalogLabel !== bare && bareId(catalogLabel) !== bare) return catalogLabel.replace(/^Claude\s+/i, '')
  const fam = /(fable|mythos|opus|sonnet|haiku)/i.exec(bare)
  if (fam) {
    const name = fam[1]![0]!.toUpperCase() + fam[1]!.slice(1).toLowerCase()
    const ver = /(?:fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/i.exec(bare) ?? /claude-(\d{1,2})(?:-(\d{1,2}))?-(?:fable|mythos|opus|sonnet|haiku)/i.exec(bare) // "claude-opus-5-5" and the older "claude-3-5-sonnet"
    return ver ? `${name} ${ver[1]}${ver[2] ? `.${ver[2]}` : ''}` : name
  }
  return bare.split(/[-_:\s]+/).filter(Boolean).map(word).join(' ').replace(/^GPT (?=\d|OSS)/, 'GPT-')
}

/** A listed name as it is, or the id in words when the provider gave no name. */
export const listedName = (id: string, label: string): string => (label === id || bareId(label) === bareId(id) ? modelDisplay(id) : label)
