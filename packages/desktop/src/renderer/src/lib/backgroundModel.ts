import type { BackgroundModelInfo } from '@boathouse/protocol'

/** The Background model picker's groups with empty groups dropped. */
export function backgroundGroups<O extends { id: string }>(groups: readonly { label: string; options: readonly O[] }[]): { label: string; options: O[] }[] {
  return groups.map((g) => ({ ...g, options: [...g.options] })).filter((g) => g.options.length)
}

/** What the inline fix shows: nothing yet, a hint to connect a model, or the select. */
export const fixMode = (info: BackgroundModelInfo | null): 'loading' | 'no-key' | 'pick' => (!info ? 'loading' : info.options.length ? 'pick' : 'no-key')

/** The preselected model: the server's cheapest pick when it is still offered, else the first option. */
export const initialChoice = (info: BackgroundModelInfo): string | undefined => (info.suggested && info.options.some((o) => o.id === info.suggested) ? info.suggested : info.options[0]?.id)
