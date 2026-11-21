import type { OpenCodeStatus } from '@boathouse/protocol'

export const OPENCODE_INSTALL_URL = 'https://opencode.ai'
/** The badge for the OpenCode row. */
export function openCodeBadge(s: OpenCodeStatus): { text: string; cls: string } {
  return s.state === 'ready' ? { text: 'Ready', cls: 'ok' } : s.state === 'not_installed' ? { text: 'Not installed', cls: '' } : s.state === 'signed_out' ? { text: 'Not signed in', cls: '' } : { text: 'Problem', cls: 'bad' }
}
