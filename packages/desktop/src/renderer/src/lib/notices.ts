/** THIRD_PARTY_NOTICES.md split into its `## name` sections: the About page lists one disclosure per section. Text before the first `##` is the page title and is dropped. */
export function parseNotices(md: string): { name: string; body: string }[] {
  return md.split(/^## /m).slice(1).map((chunk) => {
    const nl = chunk.indexOf('\n')
    return { name: chunk.slice(0, nl < 0 ? undefined : nl).trim(), body: nl < 0 ? '' : chunk.slice(nl + 1).trim() }
  }).filter((n) => n.name)
}
