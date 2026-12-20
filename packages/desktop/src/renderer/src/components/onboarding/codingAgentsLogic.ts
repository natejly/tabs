import type { ProfileEngine, ProfileLogin, ProfileStatus } from '@boathouse/protocol'

export const AGENTS: { engine: ProfileEngine; label: string; install: string }[] = [
  { engine: 'claude-code', label: 'Claude Code', install: 'curl -fsSL https://claude.ai/install.sh | bash' },
  { engine: 'codex', label: 'Codex', install: 'npm install -g @openai/codex' },
]
export type Row = { status?: ProfileStatus; login?: ProfileLogin }
/** Which numbered step an agent is on: 1 Install, 2 Sign in, 3 Paste the code (only while the CLI waits for one), 4 ready. */
export const stepOf = (r: Row): 1 | 2 | 3 | 4 => (r.status?.state === 'signed_in' ? 4 : r.status?.state === 'not_installed' ? 1 : r.login?.needsCode ? 3 : 2)

/** What the Welcome page lists after the built-in agents: the other agents found on this Mac that are not set up yet, with the one to add. */
export function newlyDetected(found: { id: string; name: string }[], added: { preset?: string }[]): { id: string; name: string }[] {
  const have = new Set(added.map((a) => a.preset).filter(Boolean))
  return found.filter((f) => !have.has(f.id))
}
/** Antigravity's steps: 1 Install (the vendor script, then Tabs' own download), 2 Sign in with agy in Terminal and add it, 3 ready (added and on). */
export const agyStep = (installed: boolean, added: boolean): 1 | 2 | 3 => (!installed ? 1 : added ? 3 : 2)
/** The project rows the import step ticks at first, and what Import selected sends. */
export const initialPicks = (rows: { path: string; preselected: boolean }[]): string[] => rows.filter((r) => r.preselected).map((r) => r.path)
