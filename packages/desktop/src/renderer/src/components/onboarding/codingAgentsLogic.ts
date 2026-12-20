import type { ProfileEngine, ProfileLogin, ProfileStatus } from '@boathouse/protocol'

export const AGENTS: { engine: ProfileEngine; label: string; install: string }[] = [
  { engine: 'claude-code', label: 'Claude Code', install: 'curl -fsSL https://claude.ai/install.sh | bash' },
  { engine: 'codex', label: 'Codex', install: 'npm install -g @openai/codex' },
]
export type Row = { status?: ProfileStatus; login?: ProfileLogin }
/** Which numbered step an agent is on: 1 Install, 2 Sign in, 3 Paste the code (only while the CLI waits for one), 4 ready. */
export const stepOf = (r: Row): 1 | 2 | 3 | 4 => (r.status?.state === 'signed_in' ? 4 : r.status?.state === 'not_installed' ? 1 : r.login?.needsCode ? 3 : 2)
