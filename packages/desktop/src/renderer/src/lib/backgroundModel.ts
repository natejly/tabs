import { attendedOnlyModel, type BackgroundModelInfo } from '@boathouse/protocol'

/** The Background model picker's groups with the models that only run chats you watch (Claude plan, OpenCode) taken out; empty groups go too. */
export function backgroundGroups<O extends { id: string }>(groups: readonly { label: string; options: readonly O[] }[]): { label: string; options: O[] }[] {
  return groups.map((g) => ({ ...g, options: g.options.filter((o) => !attendedOnlyModel(o.id)) })).filter((g) => g.options.length)
}

/** What the inline fix shows: nothing yet, a hint to add a key, or the select. */
export const fixMode = (info: BackgroundModelInfo | null): 'loading' | 'no-key' | 'pick' => (!info ? 'loading' : info.options.length ? 'pick' : 'no-key')

/** The preselected model: the server's cheapest pick when it is still offered, else the first option. */
export const initialChoice = (info: BackgroundModelInfo): string | undefined => (info.suggested && info.options.some((o) => o.id === info.suggested) ? info.suggested : info.options[0]?.id)
