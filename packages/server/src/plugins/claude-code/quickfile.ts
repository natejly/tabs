/** Rejects a quick file or shell chore before the code tool raises its approval card. */
export const QUICK_FILE_ERROR = "Not started: this is a quick file or shell task. Do it directly with one shell or file tool call (host_shell / host_read_file / host_list_directory on the owner's computer, or box_shell on your computer). A delete still needs the owner's approval. Coding sessions are only for real multi-file coding work in a repo."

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
