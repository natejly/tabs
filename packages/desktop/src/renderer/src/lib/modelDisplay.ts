/** One friendly model name for every composer. Catalog label first (a leading "Claude " dropped, the provider is on the rail), else the id in words: "anthropic:claude-opus-5-5" -> "Opus 5.5", "gpt-5.1-codex-max" -> "GPT-5.1 Codex Max". Never a raw id. */
export function modelDisplay(id: string, catalogLabel?: string): string {
  if (catalogLabel && catalogLabel !== id) return catalogLabel.replace(/^Claude\s+/i, '')
  const bare = id.slice(id.indexOf(':') + 1)
  const fam = /(fable|mythos|opus|sonnet|haiku)/i.exec(bare)
  if (fam) {
    const name = fam[1]![0]!.toUpperCase() + fam[1]!.slice(1).toLowerCase()
    const ver = /(?:fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/i.exec(bare) ?? /claude-(\d{1,2})(?:-(\d{1,2}))?-(?:fable|mythos|opus|sonnet|haiku)/i.exec(bare) // "claude-opus-5-5" and the older "claude-3-5-sonnet"
    return ver ? `${name} ${ver[1]}${ver[2] ? `.${ver[2]}` : ''}` : name
  }
  return bare.replace(/^gpt-/i, 'GPT-').split(/[-_\s]+/).filter(Boolean).map((w) => (/^\d/.test(w) || /^GPT-/.test(w) ? w : w[0]!.toUpperCase() + w.slice(1))).join(' ').replace(/^GPT (\d)/, 'GPT-$1')
}
