import fs from 'node:fs'
import path from 'node:path'
import { readPlain } from '../../regularfile.js'

// What a git folder can hold besides settings that makes git run a program, or push to another branch than the command names.

const MAX = 1024 * 1024
/** The text of a file, `undefined` when it is not there, and `null` when it cannot be read or is too long to check. */
function textOf(file: string): string | null | undefined {
  try { const t = readPlain(file, MAX + 1); return Buffer.byteLength(t) > MAX ? null : t } catch (e) { return ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '') ? undefined : null }
}
const filesIn = (dir: string): string[] => { try { return fs.readdirSync(dir) } catch { return [] } }

/** The lines in the list of a rebase that git handles itself: all but `exec`. */
const OWN_STEP = /^[ \t]*(?:$|[\r#]|(?:b|break|d|drop|e|edit|f|fixup|l|label|m|merge|noop|p|pick|r|reset|revert|reword|s|squash|t|u|update-ref)(?:[ \t\r]|$))/

/** Why an approved command must not run with the git folder `dir`, to follow the repository's name. Undefined when nothing is in the way. */
export function inTheWay(dir: string, may: { push: boolean; rebase: boolean }): string | undefined {
  if (may.rebase) { // `--continue` and `--skip` go on with the list as it is now
    const list = textOf(path.join(dir, 'rebase-merge', 'git-rebase-todo'))
    if (list === null || list?.split('\n').some((l) => !OWN_STEP.test(l))) return 'has a rebase that is not finished, and its list of steps can run a program'
  }
  if (may.push) { // the old ways to name a remote. The first can say which branches a push goes to; the second always does
    for (const [folder, says] of [['remotes', /^Push:/m], ['branches', /\S/]] as [string, RegExp][]) for (const n of filesIn(path.join(dir, folder))) {
      const t = textOf(path.join(dir, folder, n))
      if (t === null || (t && says.test(t))) return `has the file ${folder}/${n.slice(0, 100)}, which says where a push goes`
    }
  }
}
