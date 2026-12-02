/** Languages offered in a code block's header select. `id` is the highlight.js name the Markdown fence carries. */
export const LANGUAGES: { id: string; label: string }[] = [
  { id: 'bash', label: 'Bash' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'csharp', label: 'C#' },
  { id: 'css', label: 'CSS' },
  { id: 'diff', label: 'Diff' },
  { id: 'go', label: 'Go' },
  { id: 'java', label: 'Java' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'json', label: 'JSON' },
  { id: 'kotlin', label: 'Kotlin' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'php', label: 'PHP' },
  { id: 'python', label: 'Python' },
  { id: 'ruby', label: 'Ruby' },
  { id: 'rust', label: 'Rust' },
  { id: 'sql', label: 'SQL' },
  { id: 'swift', label: 'Swift' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'xml', label: 'HTML / XML' },
  { id: 'yaml', label: 'YAML' },
]

const ALIASES: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', ts: 'typescript', tsx: 'typescript', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  py: 'python', rb: 'ruby', rs: 'rust', golang: 'go', html: 'xml', svg: 'xml', yml: 'yaml', md: 'markdown', cs: 'csharp', 'c++': 'cpp', kt: 'kotlin', patch: 'diff',
}

/** The canonical select value for a fence's info string (`ts` -> `typescript`), or '' for no language. An unknown language stays as written. */
export function normalizeLang(lang: string | null | undefined): string {
  const l = (lang ?? '').trim().toLowerCase()
  return ALIASES[l] ?? l
}
export const langLabel = (lang: string | null | undefined): string => LANGUAGES.find((x) => x.id === normalizeLang(lang))?.label ?? (lang ?? '')
