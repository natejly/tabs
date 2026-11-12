import { S } from './types.js'

/** Schema bits shared by box_edit_file and host_edit_file. */
export const EDIT_PROPS = {
  old: S('Exact text to replace'),
  new: S('Replacement text'),
  replace_all: { type: 'boolean', description: 'Replace every occurrence' },
}

/** Exact-match replace for the raw file editors. Throws a tool-style error unless `old` occurs once (or `all`), or when nothing would change. */
export function replaceText(tool: string, text: string, old: string, repl: string, all: boolean): { text: string; n: number } {
  if (!old) throw new Error(`${tool} failed because old is empty. To write a whole file use the write tool.`)
  if (old === repl) throw new Error(`${tool} failed because old and new are identical, so nothing would change.`)
  const n = text.split(old).length - 1
  if (n === 0) throw new Error(`${tool} failed because old was not found. It must match exactly, including whitespace; re-read the file.`)
  if (n > 1 && !all) throw new Error(`${tool} failed because old occurs ${n} times. Add surrounding context so it occurs once, or set replace_all.`)
  return { text: text.split(old).join(repl), n }
}
