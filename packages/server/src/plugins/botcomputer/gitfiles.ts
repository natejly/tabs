import fs from 'node:fs'
import path from 'node:path'
import { readPlain } from '../../regularfile.js'
import { isShut, partsOf } from './nested.js'

// What a git folder can hold besides settings that makes git run a program, or push to another branch than the command names.

const MAX = 1024 * 1024
/** Gets a file that the user may not open. It throws, unless the check can go on without it. */
type Shut = (file: string) => void
/** The text of a file, `undefined` when it is not there, and `null` when it cannot be read or is too long to check. */
function textOf(file: string, shut: Shut): string | null | undefined {
  try { const t = readPlain(file, MAX + 1); return Buffer.byteLength(t) > MAX ? null : t } catch (e) {
    if (isShut(e)) { shut(file); return undefined }
    return ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '') ? undefined : null
  }
}
const filesIn = (dir: string): string[] => { try { return fs.readdirSync(dir) } catch { return [] } }

/** The lines in the list of a rebase that git handles itself: all but `exec`. */
const OWN_STEP = /^[ \t]*(?:$|[\r#]|(?:b|break|d|drop|e|edit|f|fixup|l|label|m|merge|noop|p|pick|r|reset|revert|reword|s|squash|t|u|update-ref)(?:[ \t\r]|$))/

/** The ways to merge that are git's own. For another name git starts a program, and a name with slashes in it can lead to one in the working folder. */
const OWN_STRATEGY = /^(?:octopus|ort|ours|recursive|resolve|subtree)$/
/** Where a rebase, and a cherry-pick or a revert, that is not finished keeps that name. The second file has the form of a settings file. */
const STRATEGIES: [string, (text: string) => string[]][] = [
  ['rebase-merge/strategy', (t) => [t.replace(/\r?\n$/, '')].filter(Boolean)],
  ['sequencer/opts', (t) => [...t.matchAll(/(?<![\w-])strategy[ \t]*(?:=([^\n]*))?(?=\n|$)/gi)].map((m) => (m[1] ?? '').replace(/^[ \t]+|[ \t\r]+$/g, ''))],
]

/** No system takes a longer path, so git finds no file by one. */
const PATH_MAX = 4096
/** Is this a path, from the top of the working folder, that git would take into an index? The file systems of macOS and Windows have more names for `.git`. */
export const isWorkingPath = (p: string): boolean => p.length <= PATH_MAX && !path.isAbsolute(p) && partsOf(p).every((s) =>
  s && s !== '.' && s !== '..' && !/^(?:\.git|git~1)[ .]*(?:[:\\]|$)/i.test(s.replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, '')))

/** Why an approved command must not run with the git folder `dir`, to follow the repository's name. Undefined when nothing is in the way. `goesOn`: it can go on with a rebase, a cherry-pick or a revert. */
export function inTheWay(dir: string, may: { push: boolean; rebase: boolean; goesOn: boolean }, shut: Shut): string | undefined {
  if (may.goesOn) for (const [file, named] of STRATEGIES) {
    const t = textOf(path.join(dir, file), shut)
    if (t === null || (t && named(t).some((n) => !OWN_STRATEGY.test(n)))) return `has the file ${file}, which names a way to merge that is not git's own`
  }
  if (may.rebase) { // `--continue` and `--skip` go on with the list as it is now
    const list = textOf(path.join(dir, 'rebase-merge', 'git-rebase-todo'), shut)
    if (list === null || list?.split('\n').some((l) => !OWN_STEP.test(l))) return 'has a rebase that is not finished, and its list of steps can run a program'
  }
  if (may.push) { // the old ways to name a remote. The first can say which branches a push goes to; the second always does
    for (const [folder, says] of [['remotes', /^Push:/m], ['branches', /\S/]] as [string, RegExp][]) for (const n of filesIn(path.join(dir, folder))) {
      const t = textOf(path.join(dir, folder, n), shut)
      if (t === null || (t && says.test(t))) return `has the file ${folder}/${n.slice(0, 100)}, which says where a push goes`
    }
  }
}
