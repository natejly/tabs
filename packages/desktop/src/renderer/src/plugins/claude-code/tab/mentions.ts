import type { CodeMentionSession } from '@boathouse/protocol'

/** One row of the `@` list. `group` names the section it starts (the picker draws a heading where it changes). `session` is set on a row that mentions another session. */
export interface MentionRow { key: string; label: string; desc?: string; group?: string; session?: string }

/** What a session mention looks like in the box: `@Fix-the-login-bug`. No spaces, so the word the caret is in stays one `@word`. */
export const sessionToken = (title: string): string => title.trim().replace(/\s+/g, '-').replace(/[@]/g, '').slice(0, 30) || 'session'

/** The `@` list: the worktree's files first, then, in a second group, the other sessions of the same repo. A group with nothing in it has no heading. */
export function mentionRows(files: readonly string[], sessions: readonly CodeMentionSession[]): MentionRow[] {
  return [
    ...files.map((f, i): MentionRow => ({ key: f, label: f, ...(i === 0 ? { group: 'Files' } : {}) })),
    ...sessions.map((s, i): MentionRow => ({ key: `session:${s.id}`, label: `@${sessionToken(s.title)}`, desc: s.title, session: s.id, ...(i === 0 ? { group: 'Sessions' } : {}) })),
  ]
}

/** Session ids still named in the text: a mention the owner deleted is not sent. */
export const keptSessions = (text: string, picked: readonly { id: string; token: string }[]): string[] => [...new Set(picked.filter((p) => text.includes(`@${p.token}`)).map((p) => p.id))]
