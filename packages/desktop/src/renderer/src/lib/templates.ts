import { BLADE_COLORS, type AgentInput } from '@boathouse/protocol'

/** One-click New Bot presets. Add a row here for another template. */
export interface BotTemplate {
  id: string
  label: string
  description: string
  input: AgentInput
}

export const BOT_TEMPLATES: BotTemplate[] = [
  {
    id: 'inbox',
    label: 'Inbox',
    description: 'Reads mail and drafts replies',
    input: {
      name: 'Inbox',
      role: 'Inbox helper',
      roleBy: 'auto',
      instructions: 'Keeps the inbox tidy: summarize unread email and draft replies.',
      color: BLADE_COLORS.coral,
      badge: 'mail',
      plugins: ['memory', 'google', 'files', 'web', 'computer', 'mac', 'code'],
    },
  },
  {
    id: 'research',
    label: 'Research',
    description: 'Looks things up and writes them down',
    input: {
      name: 'Research',
      role: 'Research',
      roleBy: 'auto',
      instructions: 'Looks things up on the web and writes a short summary.',
      color: BLADE_COLORS.lilac,
      badge: 'research',
      plugins: ['memory', 'web', 'retrieval', 'files', 'docs', 'computer', 'mac', 'code'],
    },
  },
  // Last: new Bots start general, so the coding preset is the opt-in one.
  {
    id: 'coding',
    label: 'Coding',
    description: 'Writes and fixes code in a git worktree',
    input: {
      name: 'Coding',
      role: 'Writes and fixes code',
      roleBy: 'auto',
      instructions: 'Writes and fixes code with Claude Code sessions, each in its own git worktree.',
      color: BLADE_COLORS.sky,
      badge: 'code',
      plugins: ['memory', 'computer', 'mac', 'web', 'files', 'code', 'claude-code'],
    },
  },
]
