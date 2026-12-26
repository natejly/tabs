import type { CodePermissions } from '@boathouse/protocol'
import { msg } from '../../../../shared/i18n'

export const MODES: { value: CodePermissions['mode']; label: string; hint: string }[] = [
  { value: 'ask', label: 'Ask', hint: msg('Ask before anything but reading') },
  { value: 'auto', label: 'Auto', hint: msg('Edits in the session folder run; shell and web ask') },
  { value: 'allowed', label: 'Allowed tools', hint: msg('Run the tools you list; ask for the rest') },
]
export const TOOL_SUGGESTIONS = ['git', 'gh', 'pnpm', 'npm test', 'pnpm test', 'Edit', 'Write', 'WebFetch', 'WebSearch']

/** Adds a tool or command prefix: trimmed, no blanks, no duplicates. */
export const addTool = (list: string[], v: string): string[] => { const t = v.trim(); return t && !list.includes(t) ? [...list, t] : list }
