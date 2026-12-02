import type { CodeLineageItem } from '@boathouse/protocol'

/** Helpers get their own Details section; the collapsed Lineage list keeps everything else, so no helper shows twice. */
export const splitLineage = (items: readonly CodeLineageItem[]): { helpers: CodeLineageItem[]; rest: CodeLineageItem[] } => ({
  helpers: items.filter((x) => x.relation === 'Helper'),
  rest: items.filter((x) => x.relation !== 'Helper'),
})

/** "Hand to…" offers only Bots not taking part yet. */
export const handChoices = <B extends { id: string; name: string }>(agents: readonly B[], bots: readonly string[]): { value: string; label: string }[] =>
  agents.filter((a) => !bots.includes(a.id)).map((a) => ({ value: a.id, label: a.name }))

/** The server trims and collapses whitespace, then wants 1 to 200 characters. null = nothing to save. */
export const cleanTitle = (raw: string): string | null => { const t = raw.replace(/\s+/g, ' ').trim(); return t && t.length <= 200 ? t : null }
/** What an inline rename commits: the cleaned name, or null to keep the current one (empty, too long, unchanged). */
export const renameTarget = (draft: string, current: string): string | null => { const t = cleanTitle(draft); return t === null || t === current ? null : t }
