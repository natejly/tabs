/** Shared by the coding skill, the shell guard, and Claude Code's memory gate. */
export const CODING_SKILL = 'coding'
export const CODING_FREE_PCT = 30
export const CODING_PAUSE_PCT = 15

export const hasCodingSkill = (a?: { skills?: string[] } | null): boolean => !!a?.skills?.includes(CODING_SKILL)

/** Headless coding goes through cursor_run / codex_run. Shell and tmux must not drive cursor-agent, codex or claude. */
export function blockDelegatedCli(command: string, skillOn: boolean): void {
  if (!skillOn) return
  if (/\b(cursor-agent|claude)\b/.test(command)) throw new Error('Use cursor_run for cursor-agent and claude (headless, in a worktree). Do not drive them from the shell or tmux.')
  if (/(^|[\s;&|(]|(?<!@openai)\/)codex(\s|$)/.test(command)) throw new Error('Use codex_run for codex (headless, in a worktree). Do not drive it from the shell or tmux.')
}
