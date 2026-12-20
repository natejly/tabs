import type { CodeMentionModel, CodeMentionPr, CodeMentionSession } from '@boathouse/protocol'

/** One row of the `@` list. `group` names the section it starts (the picker draws a heading where it changes). `session` is set on a row that mentions another session. */
export interface MentionRow { key: string; label: string; desc?: string; group?: string; session?: string }

/** What a session mention looks like in the box: `@Fix-the-login-bug`. No spaces, so the word the caret is in stays one `@word`. */
export const sessionToken = (title: string): string => title.trim().replace(/\s+/g, '-').replace(/[@]/g, '').slice(0, 30) || 'session'

/** The `@` list: the worktree's files first, then, in a second group, the other sessions of the same repo. A group with nothing in it has no heading. */
export function mentionRows(files: readonly string[], sessions: readonly CodeMentionSession[], models: readonly CodeMentionModel[] = []): MentionRow[] {
  return [
    ...files.map((f, i): MentionRow => ({ key: f, label: f, ...(i === 0 ? { group: 'Files' } : {}) })),
    ...sessions.map((s, i): MentionRow => ({ key: `session:${s.id}`, label: `@${sessionToken(s.title)}`, desc: s.title, session: s.id, ...(i === 0 ? { group: 'Coding' } : {}) })),
    ...models.map((m, i): MentionRow => ({ key: `model:${m.id}`, label: `@${m.id}`, desc: m.label, ...(i === 0 ? { group: 'Models' } : {}) })),
  ]
}

/** Session ids still named in the text: a mention the owner deleted is not sent. */
export const keptSessions = (text: string, picked: readonly { id: string; token: string }[]): string[] => [...new Set(picked.filter((p) => text.includes(`@${p.token}`)).map((p) => p.id))]

/** The `#` list: open pull requests. */
export const prRows = (prs: readonly CodeMentionPr[]): MentionRow[] => prs.map((p, i): MentionRow => ({ key: `pr:${p.number}`, label: `#${p.number}`, desc: p.title, ...(i === 0 ? { group: 'Pull requests' } : {}) }))

/** The `#123` the caret is in (start of the box or after a space), or undefined. */
export function prAt(text: string, caret: number): { start: number; query: string } | undefined {
  const m = /(^|\s)#([^\s#]*)$/.exec(text.slice(0, caret))
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : undefined
}

/** Models still named in the text (`@id`, whole word): a mention the owner deleted is not sent. */
export const keptModels = (text: string, ids: readonly string[]): string[] => ids.filter((id) => new RegExp(`(^|\\s)@${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`).test(text))

/** PR numbers still named in the text (`#12`, whole word). */
export const keptPrs = (text: string, nums: readonly number[]): number[] => nums.filter((n) => new RegExp(`(^|\\s)#${n}(?=\\s|$)`).test(text))
