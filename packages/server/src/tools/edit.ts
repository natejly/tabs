import { S } from './types.js'

/** Schema bits shared by box_edit_file and host_edit_file. */
export const EDIT_PROPS = {
  old: S('Exact text to replace'),
  new: S('Replacement text'),
  replace_all: { type: 'boolean', description: 'Replace every occurrence' },
}

/** Exact-match replace for the raw file editors. Throws a tool-style error unless `old` occurs once (or `all`), or when nothing would change. */
export function replaceText(tool: string, text: string, old: string, repl: string, all: boolean): { text: string; n: number } {
  if (!old) throw new Error(`${tool} failed because "old" is empty. To write a whole file use the write tool.`)
  if (old === repl) throw new Error(`${tool} failed because "old" and "new" are identical, so nothing would change.`)
  let n = text.split(old).length - 1
  // The model writes \n; a CRLF file has \r\n. Retry the multi-line edit in CRLF.
  if (n === 0 && old.includes('\n') && !old.includes('\r\n') && text.includes('\r\n')) {
    const crlf = (x: string) => x.replace(/\n/g, '\r\n')
    if (text.includes(crlf(old))) (old = crlf(old), repl = crlf(repl), n = text.split(old).length - 1)
  }
  if (n === 0) throw new Error(`${tool} failed because "old" not found. It must match exactly, including whitespace; re-read the file.`)
  if (n > 1 && !all) throw new Error(`${tool} failed because "old" matches ${n} times. Add surrounding context so it occurs once, or set replace_all.`)
  return { text: text.split(old).join(repl), n }
}

/** The edit tools decode the file as UTF-8 and write it all back: any other byte would be replaced silently. `bytes` when the tool has them, else the decoded text (invalid bytes then show as U+FFFD, so a file that really holds one is refused too). */
export function requireUtf8(tool: string, file: Buffer | string): void {
  const bad = typeof file === 'string' ? file.includes('\0') || file.includes('\uFFFD') : file.includes(0) || !Buffer.from(file.toString('utf8'), 'utf8').equals(file)
  if (bad) throw new Error(`${tool} failed because the file is not UTF-8 text; use the shell for this file.`)
}
