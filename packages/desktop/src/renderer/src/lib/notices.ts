/** THIRD_PARTY_NOTICES.md split into its `## name` sections: the About page lists one disclosure per section. Text before the first `##` is the page title and is dropped. */
export function parseNotices(md: string): { name: string; body: string }[] {
  return md.split(/^## /m).slice(1).map((chunk) => {
    const nl = chunk.indexOf('\n')
    return { name: chunk.slice(0, nl < 0 ? undefined : nl).trim(), body: nl < 0 ? '' : chunk.slice(nl + 1).trim() }
  }).filter((n) => n.name)
}

/** Notices whose name or text contains every word of the query (any case); an empty query keeps them all. */
export function filterNotices<T extends { name: string; body: string }>(list: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length ? list.filter((n) => { const t = `${n.name}\n${n.body}`.toLowerCase(); return words.every((w) => t.includes(w)) }) : list
}
