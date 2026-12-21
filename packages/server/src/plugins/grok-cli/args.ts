/**
 * `ask`: read-only: no edit rule is given (a deny rule is). `default`: the normal path: an allow rule for edits in the session folder is given (what is checked here is the argv; that grok then refuses other shell commands and edits elsewhere, since a headless run cannot ask, was seen on 2.0.15 only);
 * the session's tripwire (query.ts) stops a started call that is not allowed. `force`: `--always-approve`, runs everything (Skip permissions only).
 * `--permission-mode acceptEdits` is not used: on grok 2.0.15 a headless run with it still refuses a Write ("No one can approve this action in a non-interactive session").
 */
export type Access = 'ask' | 'default' | 'force'

export interface ArgsIn { prompt: string; model?: string; resumeId?: string; access?: Access; cwd: string }

/** The edit rule of the normal path: `./**` is the working directory (grok's own scoping, so a folder name never has to be escaped into a glob). */
export const EDIT_ALLOW = 'Edit(./**)'

/**
 * argv for one headless turn. The prompt follows `--`, so a word such as `update` is not read as a subcommand and a prompt that starts with a dash is still words.
 * The child's cwd is the session folder as well. Never an API key, never `--yolo` outside Skip permissions.
 */
export function buildArgs(a: ArgsIn): string[] {
  const out = ['-p', '--output-format', 'streaming-messages-json', '--cwd', a.cwd]
  if (a.model) out.push('--model', a.model)
  if (a.resumeId) out.push('--resume', a.resumeId)
  if (a.access === 'force') out.push('--always-approve')
  else if (a.access === 'ask') out.push('--deny', 'Edit')
  else out.push('--allow', EDIT_ALLOW)
  out.push('--', a.prompt)
  return out
}
