import type { SetupSection } from './sections/types'

/** The setup page's rows: the built-in ones and those of enabled plugins, low `order` first; a plugin cannot replace a built-in row. */
export function mergeSections(core: readonly SetupSection[], extra: readonly SetupSection[]): SetupSection[] {
  const have = new Set(core.map((s) => s.id))
  return [...core, ...extra.filter((s) => !have.has(s.id) && !!have.add(s.id))].sort((a, b) => a.order - b.order)
}
