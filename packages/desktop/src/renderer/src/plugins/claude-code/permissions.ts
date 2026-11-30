import type { CodePermissions } from '@boathouse/protocol'

export const MODES: { value: CodePermissions['mode']; label: string; hint: string }[] = [
  { value: 'ask', label: 'Ask', hint: 'Ask before anything but reading' },
  { value: 'auto', label: 'Auto', hint: 'Edits in the session folder run; shell and web ask' },
  { value: 'allowed', label: 'Allowed tools', hint: 'Run the tools you list; ask for the rest' },
  { value: 'plan', label: 'Plan', hint: 'Claude Code plans first and edits nothing until you approve the plan' },
]
export const TOOL_SUGGESTIONS = ['git', 'gh', 'pnpm', 'npm test', 'pnpm test', 'Edit', 'Write', 'WebFetch', 'WebSearch']

/** Adds a tool or command prefix: trimmed, no blanks, no duplicates. */
export const addTool = (list: string[], v: string): string[] => { const t = v.trim(); return t && !list.includes(t) ? [...list, t] : list }
