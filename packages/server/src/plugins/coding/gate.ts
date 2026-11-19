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

export const QUICK_FILE_ERROR = "Not started: this is a quick file or shell task. Do it directly with one shell or file tool call (host_shell / host_read_file / host_list_directory on the owner's Mac, or box_shell on your computer). A delete still needs the owner's approval. Coding CLIs are only for real multi-file coding work in a repo."

const QUICK_VERB = /^(?:(?:please|can you|could you|go|just)\s+)*(?:copy|cp|move|mv|rename|duplicate|unzip|extract|untar|decompress|read|cat|show|list|ls|find|locate|open|grab|fetch|mkdir|delete|rm|remove|trash|(?:make|create)\s+(?:a\s+|the\s+)?(?:new\s+)?(?:folder|directory))\b/i
const CODING_SIGNAL = /\b(fix(?:es|ed)?|bugs?|tests?|failing|features?|implement\w*|refactor\w*|build|compil\w*|commits?|pull requests?|prs?|merge|debug\w*|deploy\w*|lint\w*|typecheck\w*|migrat\w*|code|coding|functions?|components?|endpoints?|write|edit|change the code|why|crash\w*|errors?|broken|investigat\w*|repro\w*)\b/i

/** True for a short copy/move/read/find-style brief with no coding signal. */
// ponytail: keyword heuristic; long or mixed briefs pass through to the coding CLI. Add a classifier if misses matter.
export function quickFileTask(text: string): boolean {
  const t = text.trim()
  return t.length <= 300 && QUICK_VERB.test(t) && !CODING_SIGNAL.test(t)
}

/** prepare hook for coding-CLI start tools: rejects a quick file task before the approval card. */
export function guardQuickFile(i: Record<string, unknown>): Record<string, unknown> {
  if (i.resume) return i
  const p = typeof i.prompt === 'string' ? i.prompt : '', t = typeof i.title === 'string' ? i.title : ''
  if (CODING_SIGNAL.test(`${t} ${p}`)) return i
  if (quickFileTask(p) || quickFileTask(t)) throw new Error(QUICK_FILE_ERROR)
  return i
}
