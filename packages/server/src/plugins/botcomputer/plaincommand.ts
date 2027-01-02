import path from 'node:path'
import { ASSIGN, gitSub, parse, peel, SHELL_NAMES, type Argv } from '../../destructive.js'
import { under } from '../claude-code/secretpaths.js'
import { withoutMessages } from './messages.js'
import { fold } from './nested.js'

// What an approved command does with git, read from its text: only for a command that is plain enough to be sure.

/**
 * The simple commands of a line, each as the words its program gets; redirects to nowhere (`2>&1`, `>/dev/null`) are left out.
 * Undefined when only the shell can say what runs, and when: a variable, a pattern, a group, `$(...)`, a here-document, a comment, output to a file, or a command in the background.
 */
export function plainSteps(command: string): string[][] | undefined {
  const steps: string[][] = []
  let words: string[] = [], word: string | undefined, quoted = false, q = '', target = false // target: the next word is where a redirect goes
  const endWord = (): boolean => {
    if (word === undefined) return true
    const ok = !target || /^(?:\d|\/dev\/null)$/.test(word)
    if (!target) words.push(word)
    word = undefined; quoted = target = false
    return ok
  }
  const endStep = (): boolean => { const ok = endWord() && !target; if (words.length) steps.push(words); words = []; return ok }
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!, next = command[i + 1]
    if (q === "'") { if (c === q) q = ''; else word += c; continue }
    if (c === '\\') {
      if (next === undefined || next === '\n') return undefined
      if (q && !'"\\$`'.includes(next)) { word += c; continue }
      word = (word ?? '') + next; quoted = true; i++; continue
    }
    if (c === '$' || c === '`') return undefined
    if (q) { if (c === q) q = ''; else word += c; continue }
    if (c === "'" || c === '"') { q = c; word ??= ''; quoted = true; continue }
    if (c === ' ' || c === '\t') { if (!endWord()) return undefined; continue }
    if (c === '>' || c === '<') {
      const op = /^(?:>>|>\||>&|<&|<>|[<>](?!<))/.exec(command.slice(i, i + 3))?.[0]
      if (!op || target) return undefined
      if (word !== undefined && /^\d+$/.test(word) && !quoted) { if (word.length > 1) return undefined; word = undefined } // the number of what is redirected
      else if (!endWord()) return undefined
      target = true; i += op.length - 1; continue
    }
    if (c === '&' && next !== '&') return undefined // `&>` is one command in some shells and two in others; after `x &` the order is not the written one
    if (c === '\n' || c === ';' || c === '&' || c === '|') { if (c === '&') i++; if (!endStep()) return undefined; continue }
    if ('(){}*?['.includes(c) || (c === '#' && word === undefined) || (c === '~' && (word === undefined || /[=:]$/.test(word)))) return undefined
    word = (word ?? '') + c
  }
  return !q && endStep() ? steps : undefined
}

/**
 * One `git push`, `git fetch` or `git pull`: `to` is the remote or address it names, `from` every folder it may run in, `names` what a push sends under the name it has here.
 * `loose`: it names no remote, and a step before it can stop halfway, with no branch checked out.
 */
export interface Trip { push: boolean; to?: string; from: string[]; names?: string[]; loose?: true }
const SENDS = ['push', 'fetch', 'pull']
/** Git commands that stay in the repository and on its branch, and leave its settings alone. */
const STAYS = ['add', 'blame', 'commit', 'describe', 'diff', 'log', 'ls-files', 'rev-parse', 'shortlog', 'show', 'status', 'tag']
/** The same, but files and folders can be others afterwards. */
const CHANGES = ['cherry-pick', 'clean', 'merge', 'mv', 'pull', 'reset', 'restore', 'revert', 'rm']
/** The same, but afterwards another branch can be checked out as well, or a branch can have another remote. */
const BRANCHES = ['branch', 'checkout', 'rebase', 'stash', 'switch']
/** The forms of those that keep the branch and its remote. */
const keepsBranch = (sub: string, rest: string[], options: string[]): boolean => (sub === 'stash' && !rest.includes('branch')) || (sub === 'rebase' && rest.length - options.length < 2 && options.every((o) => /^(?:-[fqv]+|--(?:autostash|force-rebase|no-autostash|no-ff|quiet|stat|verbose))$/.test(o)))
/** Programs that only read, and gh commands that leave the repository's settings alone. */
const READS = ['cat', 'echo', 'grep', 'head', 'ls', 'pwd', 'sleep', 'tail', 'test', 'true', 'wc']
const GH = /^(?:pr|issue|run) (?:checks|comment|create|list|status|view)$/
/** Options that change neither where a push, fetch or pull goes nor what runs for it. */
const PUSH_OPT = /^(?:-[dfnquv]+|--(?:all|atomic|branches|delete|dry-run|follow-tags|force|force-if-includes|force-with-lease(?:=.*)?|no-verify|porcelain|progress|prune|quiet|set-upstream|tags|verbose))$/s
const FETCH_OPT = /^(?:-[fnpqrtv]+|--(?:autostash|depth=\d+|ff|ff-only|force|no-autostash|no-commit|no-edit|no-ff|no-rebase|no-stat|no-tags|progress|prune|quiet|rebase(?:=(?:true|merges))?|squash|stat|tags|unshallow|verbose))$/
const FOLDERS_MAX = 40

/** One `git mv` in a command, as written. `at`: the folders it can run in, as the command names them; `sure`: it can run in no other. `force`: it can replace what has the name. `gone`: what the steps between it and the `git mv` before it take away by name.
 * `after`: it only runs when each `git mv` before it did what it says, and no other step moves a thing. `stands`: it moves the folder that the command is in, or one around it.
 */
export interface Move { from: string[]; to: string; at: string[]; sure: boolean; force: boolean; gone: string[]; after: boolean; stands: boolean }
const MV = /\bmv\b/
/** A word that the shell can make another one of. */
const OPEN = /[$`*?]|\[.|\{./
/** What the shell itself has that can take it to another folder besides a plain `cd`, or that stands in front of one. */
const GOES = /^(?:\.|!|alias|builtin|chdir|command|do|elif|else|enable|eval|if|mapfile|popd|pushd|readarray|source|then|time|trap|until|while)$/
/** Those of them that run a text which is not read here, or have one run later. */
const HIDES = /^(?:\.|alias|enable|eval|mapfile|readarray|source|trap)$/
/** What the shell has that changes no folder. */
const KEEPS = /^(?::|\[|export|false|printf|set|unset)$/
/** Commands that can give a program another name. */
const NAMES = /^(?:alias|cp|hash|install|ln)$/, GIT_ITSELF = /(?:^|[\s=/])git(?:\.exe)?(?:\s|$)/

/** Does a step run what another one keeps or prints: a shell that gets its commands from there, or an editor for a message? Also one with a `$(...)` that `parse` ended at a `)` in quotes, or in a `case`: the rest of it is in a word then, with one `)` too many. */
function runsText(step: Argv): boolean {
  const { rest: [program = '', ...args], wraps } = peel(step), name = path.basename(program).toLowerCase()
  return step.some((w) => /\$\{?_\b|(?:EDITOR|\bVISUAL|(?:core|sequence)\.editor)(?!=(?:true|:)$)/.test(w)) // `$_`: the last word of the step before it
    || (!!step.dyn && step.some((w) => w.split(')').length > w.split('(').length)) || ((!!step.from || !!step.dyn || !args.length || args.some((w) => OPEN.test(w))) && (SHELL_NAMES.includes(name) || /^(?:\.|eval|source)$/.test(name) || wraps.some((w) => /xargs$/i.test(w))))
}
/**
 * What a step says about a `git mv`. `moves`: it has one, or a git command that is only known when it runs. `says`: it has the word `mv` where a program could get it. `open`: with that word from another step it could be one.
 * `lines`: words that can be a command line themselves (`sh -c`, `rebase -x`). In a message or the name of a file for another git command, `mv` moves nothing, unless `run`: something in the command runs such a text.
 */
function lookForMove(step: Argv, run: boolean): { moves: boolean; says: boolean; open: boolean; lines: string[] } {
  const { rest: words, envs, wraps, unsure } = peel(step), [program = '', ...args] = words, name = path.basename(program).toLowerCase()
  const says = (w: string[]): boolean => MV.test(w.join(' ')), linesIn = (w: string[]): string[] => w.filter((x) => /\s/.test(x))
  if (!unsure && /^git(?:\.exe)?$/.test(name)) {
    const { sub, rest } = gitSub(args), before = [...envs, ...(sub ? args.slice(0, -rest.length - 1) : args)], { runs } = gitSub([sub, ...rest]), read = runs || run ? [...step] : before
    return {
      moves: /^mv\b/.test(sub) || OPEN.test(sub) || says(read) || (sub.length < 2 && (!!step.dyn || wraps.some((w) => /xargs$/i.test(w)))), // `$(...)` leaves a word empty or shorter, and xargs adds words
      says: says(read), open: runs || before.some((w) => !w || OPEN.test(w) || w.startsWith('--config-env')), lines: linesIn(read),
    }
  }
  if (!unsure && name === 'mv') return { moves: false, says: false, open: false, lines: [] }
  const from = step.dyn ? 0 : step.findIndex((w) => /\bgit\b|GIT_CONFIG|[$`]/i.test(w))
  const renames = NAMES.test(name) && (!!step.dyn || GIT_ITSELF.test(args.join(' ')) || args.some((w) => /[$`]/.test(w)))
  return {
    moves: from >= 0 && says(step.slice(from)), says: says(step), open: renames || (words.length > 0 && (!program || OPEN.test(program))),
    lines: [...linesIn(step), ...(name === 'eval' ? [args.join(' ')] : [])],
  }
}
/** Can git move a file in these steps? `runs`: something in the command around them runs a text that can come from a message. `said`: the word is in that command. `seen`: the lines that were read. `eval` gives each of its lines twice, so a line in a line in a line would take twice as long at every level. */
function canMove(steps: Argv[], runs: boolean, said = false, seen = new Set<string>()): boolean {
  const run = runs || steps.some(runsText), all = steps.map((s) => lookForMove(s, run)), says = said || all.some((s) => s.says)
  return all.some((s) => s.moves || (s.open && says) || s.lines.some((l) => {
    const line = `${says} ${l}`
    return !seen.has(line) && canMove(parse(l), run, says, seen.add(line))
  }))
}

/** Does a step only show its words, or send them as the text of a pull request or an issue? */
const shows = (step: Argv): boolean => (READS.includes(step[0]!) && step[0] !== 'test') || (step[0] === 'printf' && !step[1]?.startsWith('-v')) || (step[0] === 'gh' && GH.test(step.slice(1, 3).join(' ')))
/** The steps without those whose words are only shown, when that is where they end: not in a file, in another program or in a word of another step. `plain`: plainSteps can read the command, so it has no groups and no output to a file. */
function withoutShown(steps: Argv[], plain: boolean): Argv[] {
  const pipes = steps.some((s) => s.from), last = steps.reduce((n, s, i) => (s.dyn ? i : n), -1) // what is in a `$(...)` comes before the step around it
  if (plain ? pipes && steps.some((s) => GOES.test(s[0]!) || /^(?:done|fi|for)$/.test(s[0]!)) : pipes || steps.some((s) => s.join(' ').replace(/(?:^|(?<= ))\d?>(?:&\d|>? ?\/dev\/null)(?= |$)/g, '').match(/[<>]/))) return steps
  const ends = (s: Argv): boolean => shows(s) && steps.every((to) => to.from !== s || ends(to))
  return steps.filter((s, i) => i <= last || !ends(s))
}

/**
 * Each `git mv` in a command that starts in `cwd`. Undefined when there can be one that only the shell or another program can read. `steps`: what plainSteps says about the command.
 * `known`: tripsOf knew every program, so git runs only where a step starts with it.
 */
export function movesOf(command: string, steps: string[][] | undefined, known: boolean, cwd: string): Move[] | undefined {
  const moves: Move[] = [], isMove = (words: string[]): boolean => words[0] === 'git' && gitSub(words.slice(1)).sub === 'mv'
  let at = [cwd], sure = !/CDPATH/.test(command), same = true, gone: string[] = [], lost = false, after = !/[;|\n]/.test(command) // same: no folder can be another one by now; lost: the command goes to more folders than are followed, or to one that only the shell reads
  let here: string | undefined = cwd // where it is when each `cd` did what it says
  const into = (from: string[], dir: string): string[] => (path.isAbsolute(dir) ? [dir] : from.map((d) => `${d}/${dir}`))
  for (const all of steps ?? []) {
    const words = all.slice(Math.max(all.findIndex((w) => !ASSIGN.test(w)), 0)), [program = '', ...args] = words, git = program === 'git' ? gitSub(args) : undefined
    if (program === 'cd') { // it may also stay where it was
      if (args.length !== 1 || args[0]!.startsWith('-') || !same) sure = false
      const dirs = args.filter((a) => !a.startsWith('-')), to = dirs.flatMap((a) => into(at, a).map((d) => path.resolve(d)))
      here = here !== undefined && dirs.length ? path.resolve(here, dirs[0]!) : undefined
      if (new Set([...at, ...to]).size > FOLDERS_MAX) lost = true; else at = [...new Set([...at, ...to])]
    } else if (GOES.test(program) || (program === 'set' && /P|physical/.test(args.join(' ')))) { sure = false; lost ||= HIDES.test(peel(words).rest[0] ?? '') }
    const rest = git ? git.rest : args, end = rest.indexOf('--'), names = rest.filter((w, i) => (end >= 0 && i > end) || !/^-./.test(w)), before = git ? args.slice(0, args.length - rest.length - 1) : []
    let from = at, runs = here, plain = true
    for (let i = 0; i < before.length; i++) if (before[i] === '-C') { const dir = before[++i] ?? '.'; from = into(from, dir); runs &&= path.resolve(runs, dir) } else plain &&= ['-P', '--no-pager'].includes(before[i]!)
    if (isMove(all)) {
      const to = names.pop()
      const options = rest.filter((w, i) => (end < 0 || i < end) && /^-./.test(w))
      if (to !== undefined && names.length) { if (lost) return undefined; moves.push({ from: names, to, at: from, sure: sure && plain && (same || from === at), force: options.some((o) => /^-(?:[a-z]*f|-f)/.test(o)), gone, after: after && same, stands: !!here && !!runs && names.some((w) => under(fold(here!), fold(path.resolve(runs!, w)))) }); gone = [] }
      after &&= options.every((o) => o === '-v') // `-k` and `-n` leave things where they are
      continue
    }
    if (/^(?:mv|rm|rmdir)$/.test(git ? git.sub : program)) gone = [...gone, ...from.flatMap((d) => names.map((w) => path.resolve(d, w)))]
    same &&= program === 'cd' || READS.includes(program) || KEEPS.test(program) || ASSIGN.test(program) || (program === 'gh' && GH.test(args.slice(0, 2).join(' '))) || (!!git && !git.runs && STAYS.includes(git.sub))
  }
  if (known) return moves
  const read = (text: string): Argv[] => parse(text).filter((s) => !steps || !isMove(s)), short = read(withoutMessages(command))
  const run = short.some((s) => { const { rest, unsure } = peel(s); return runsText(s) || !!unsure || rest[0] === 'alias' || (rest.length > 0 && (!rest[0] || OPEN.test(rest[0]))) }) // a text can come back as a command
  return canMove(run ? read(command) : withoutShown(short, !!steps), run) ? undefined : moves
}

/** Every push, fetch and pull in a command that starts in `cwd`. Undefined when something in it is not known here: it could push as well, or change where a push goes. */
export function tripsOf(steps: string[][] | undefined, cwd: string): Trip[] | undefined {
  if (!steps) return undefined
  const trips: Trip[] = []
  let at = [cwd], changed = false, moved = false, loose = false // changed: a folder can be another one by now; moved: so can the branch, or its remote
  const into = (from: string[], dir: string | undefined): string[] | undefined => (!dir || changed || /^-|(?:^|\/)\.\.(?:\/|$)/.test(dir) ? undefined : from.map((d) => path.resolve(d, dir)))
  for (const [program, ...args] of steps) {
    if (program === 'cd') {
      const to = args.length === 1 ? into(at, args[0]) : undefined
      if (!to || (at = [...new Set([...at, ...to])]).length > FOLDERS_MAX) return undefined // it may also stay where it was
    } else if (program === 'git') {
      let from: string[] | undefined = at, i = 0
      for (; from && ['-C', '-P', '--no-pager'].includes(args[i]!); i++) if (args[i] === '-C') from = into(from, args[++i])
      const sub = args[i] ?? '', rest = args.slice(i + 1), options = rest.filter((a) => a.startsWith('-'))
      if (!from || rest.some((a) => /^--ou|(?:^|\/)\.git(?:\/|$)/i.test(a))) return undefined // `--output=f` writes a file
      if (SENDS.includes(sub)) {
        if (!options.every((a) => (sub === 'push' ? PUSH_OPT : FETCH_OPT).test(a))) return undefined
        const [to, ...refs] = rest.filter((a) => !a.startsWith('-')), names = sub === 'push' ? refs.filter((r) => !r.includes(':')).map((r) => r.replace(/^\+/, '')) : []
        trips.push({ push: sub === 'push', to, from, ...(names.length ? { names } : {}), ...(loose && to === undefined ? { loose } : {}) })
      } else if (![...STAYS, ...CHANGES, ...BRANCHES].includes(sub) || (sub === 'rebase' && options.some((a) => /^-[^-]*[xi]|^--[ei]/.test(a)))) return undefined
      changed ||= [...CHANGES, ...BRANCHES].includes(sub) && sub !== 'branch'
      moved ||= BRANCHES.includes(sub) && !keepsBranch(sub, rest, options)
      loose ||= ['pull', 'rebase'].includes(sub)
    } else if (program === 'gh' ? !GH.test(args.slice(0, 2).join(' ')) : !READS.includes(program!)) return undefined
  }
  return moved && trips.some((t) => t.to === undefined) ? undefined : trips
}
