import path from 'node:path'
import { gitSub, parse, peel, type Argv } from '../../destructive.js'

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

/** One `git mv` in a command, as written. */
export interface Move { from: string[]; to: string }
const MV = /\bmv\b/
/** A word that the shell can make another one of. */
const OPEN = /[$`*?]|\[.|\{./
/**
 * What a step says about a `git mv`. `moves`: it has one, or a git command that is only known when it runs. `says`: it has the word `mv` where a program could get it. `open`: with that word from another step it could be one.
 * `lines`: words that can be a command line themselves (`sh -c`, `rebase -x`). In a message or the name of a file for another git command, `mv` moves nothing.
 */
function lookForMove(step: Argv): { moves: boolean; says: boolean; open: boolean; lines: string[] } {
  const { rest: words, envs, wraps, unsure } = peel(step), [program = '', ...args] = words, name = path.basename(program).toLowerCase()
  const says = (w: string[]): boolean => MV.test(w.join(' ')), linesIn = (w: string[]): string[] => w.filter((x) => /\s/.test(x))
  if (!unsure && /^git(?:\.exe)?$/.test(name)) {
    const { sub, rest } = gitSub(args), before = [...envs, ...(sub ? args.slice(0, -rest.length - 1) : args)], { runs } = gitSub([sub, ...rest]), read = runs ? [...step] : before
    return {
      moves: sub === 'mv' || OPEN.test(sub) || says(read) || (sub.length < 2 && (!!step.dyn || wraps.some((w) => /xargs$/i.test(w)))), // `$(...)` leaves a word empty or shorter, and xargs adds words
      says: says(read), open: runs || before.some((w) => !w || OPEN.test(w) || w.startsWith('--config-env')), lines: linesIn(read),
    }
  }
  if (!unsure && name === 'mv') return { moves: false, says: false, open: false, lines: [] }
  const from = step.dyn ? 0 : step.findIndex((w) => /\bgit\b|GIT_CONFIG|[$`]/i.test(w))
  return { moves: from >= 0 && says(step.slice(from)), says: says(step), open: words.length > 0 && (!program || OPEN.test(program)), lines: [...linesIn(step), ...(name === 'eval' ? [args.join(' ')] : [])] }
}
/** Can git move a file in these steps? `said`: the word is in the command around them. */
function canMove(steps: Argv[], said = false): boolean {
  const all = steps.map(lookForMove), says = said || all.some((s) => s.says)
  return all.some((s) => s.moves || (s.open && says) || s.lines.some((l) => canMove(parse(l), says)))
}
/**
 * Each `git mv` in a command. Undefined when there can be one that only the shell or another program can read. `steps`: what plainSteps says about the command.
 * `known`: tripsOf knew every program, so git runs only where a step starts with it.
 */
export function movesOf(command: string, steps: string[][] | undefined, known: boolean): Move[] | undefined {
  const moves: Move[] = [], others: Argv[] = []
  for (const words of steps ?? parse(command)) {
    const git = steps && words[0] === 'git' ? gitSub(words.slice(1)) : undefined
    if (git?.sub !== 'mv') { if (!known) others.push(words); continue }
    const end = git.rest.indexOf('--'), names = git.rest.filter((w, i) => (end >= 0 && i > end) || !/^-./.test(w)), to = names.pop()
    if (to !== undefined && names.length) moves.push({ from: names, to })
  }
  return canMove(others) ? undefined : moves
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
