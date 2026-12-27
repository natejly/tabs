import type { CodePermissions } from '@boathouse/protocol'
import { msg } from '../../../../shared/i18n'

/** What runs without a card in every session; the session's own permission (its Auto reviews commands) decides the rest, so none of these promises that a command asks. */
export const MODES: { value: CodePermissions['mode']; label: string; hint: string }[] = [
  { value: 'ask', label: msg('Ask'), hint: msg('Reading runs; the session\'s own permission decides the rest') },
  { value: 'auto', label: msg('Allow edits'), hint: msg('Edits in the session folder run; the session\'s own permission decides the rest') },
  { value: 'allowed', label: msg('Allowed tools'), hint: msg('The tools you list run; the session\'s own permission decides the rest') },
]
export const TOOL_SUGGESTIONS = ['git', 'gh', 'pnpm', 'npm test', 'pnpm test', 'Edit', 'Write', 'WebFetch', 'WebSearch']

/** Adds a tool or command prefix: trimmed, no blanks, no duplicates. */
export const addTool = (list: string[], v: string): string[] => { const t = v.trim(); return t && !list.includes(t) ? [...list, t] : list }
