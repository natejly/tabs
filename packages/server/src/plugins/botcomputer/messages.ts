import { dropKeywords, envRuns, gitSub, parse, peel } from '../../destructive.js'

// The usual way to give a commit or a pull request a text with several lines is a here-document. The shell runs nothing of it, but read as a command line each of its lines looks like a step.

/** Git commands for which a message is only a message, and gh commands that send one. */
const GIT = ['commit', 'merge', 'notes', 'stash', 'tag'], GH = /^(?:(?:pr|issue) (?:close|comment|create|edit|merge|review)|release (?:create|edit))$/
/** The option before a text, and one that says that the text comes from what the program reads. */
const BEFORE = /^(?:-[a-zA-Z]*[bmnt]|--(?:body|message|notes|title)=?)$/, READS = /(?:^| )(?:-[a-zA-Z]*F ?|--(?:body-|notes-)?file[ =])-(?: |$)/
/** Does a text that comes next in `step` only become a message? `read`: as what the program reads, not as its next word. */
function toMessage(step: string, read: boolean): boolean {
  const words = [...parse(step).at(-1) ?? []]; dropKeywords(words)
  const { rest: [program, ...args], envs, wraps, unsure } = peel(words), git = gitSub(args)
  if (unsure || wraps.length || envs.some(envRuns) || !(program === 'git' ? !git.runs && GIT.includes(git.sub) : program === 'gh' && GH.test(args.slice(0, 2).join(' ')))) return false
  return read ? READS.test(args.join(' ')) : BEFORE.test(args.at(-1) ?? '')
}

/** Something that this reader does not follow. */
class Odd extends Error {}
/** The start of a here-document: with a tag in quotes, the shell leaves the text as it is. */
const HERE = /<<(-?)[ \t]*(?:(['"])([\w.-]+)\2|([\w.-]+))(?=[\s;&|])/y
/** A word that is only the text of one, up to the start of it. */
const WORD = /"\$\([ \t\n]*cat[ \t]+(?=<<)/y

/**
 * The command without the texts that a here-document gives to a commit, a tag or a pull request (`-m "$(cat <<'E' ...)"`, `-F - <<'E' ...`).
 * It has to know what is in quotes and what is not. So the command comes back as it is when anything in it is not followed here: backquotes, `case`, `${x:-y}`, `$((1))`, `$'x'`, a here-document in another `$(...)`.
 */
export function withoutMessages(command: string): string {
  if (!command.includes('<<')) return command
  let out = '', kept = 0
  const cut = (from: number, to: number, by = ''): void => { out += command.slice(kept, from) + by; kept = to }
  const at = (r: RegExp, i: number): RegExpExecArray | null => { r.lastIndex = i; return r.exec(command) }
  /** Where the text that starts at `i` ends, with its last line, and whether it is only text. */
  const textAt = (i: number, [, dash, quote, a, b]: RegExpExecArray): { end: number; only: boolean } => {
    for (let p = i; ;) {
      const e = command.indexOf('\n', p), end = e < 0 ? command.length : e, line = command.slice(p, end)
      if ((dash ? line.replace(/^\t+/, '') : line) === (a ?? b)) return { end, only: !!quote || !/[$`\\]/.test(command.slice(i, p)) }
      if (e < 0) throw new Odd()
      p = e + 1
    }
  }
  const quoted = (i: number): number => { const e = command.indexOf("'", i + 1); if (e < 0) throw new Odd(); return e + 1 }
  /** After what is in double quotes from `i`. */
  const inDouble = (i: number): number => {
    for (i++; command[i] !== '"';) { if (i >= command.length || command[i] === '`') throw new Odd(); i = command[i] === '\\' ? i + 2 : command[i] === '$' ? dollar(i) : i + 1 }
    return i + 1
  }
  const dollar = (i: number): number => {
    const next = command[i + 1]
    if (next === '{') { const m = at(/\$\{\w+\}/y, i); if (!m) throw new Odd(); return i + m[0].length }
    if (next !== '(') return i + 1
    if (command[i + 2] === '(') throw new Odd()
    for (i += 2; command[i] !== ')';) { if (i >= command.length || '#(<'.includes(command[i]!)) throw new Odd(); i = step(i) }
    return i + 1
  }
  /** After one character that is not in quotes, or after the quotes that it opens. */
  const step = (i: number): number => {
    const c = command[i]!
    if (c === '`' || (c === '$' && command[i + 1] === "'") || (at(/case\s/y, i) && /[\s;&|()]/.test(command[i - 1] ?? ' '))) throw new Odd()
    return c === '\\' ? i + 2 : c === "'" ? quoted(i) : c === '"' ? inDouble(i) : c === '$' ? dollar(i) : i + 1
  }
  /** After a word that is only a message, which is then cut. */
  const message = (i: number, start: number): number | undefined => {
    const word = at(WORD, i), tag = i + (word?.[0].length ?? 0), here = word && at(HERE, tag), line = here && at(/[ \t]*\n/y, tag + here[0].length)
    if (!here || !line) return undefined
    const first = tag + here[0].length + line[0].length, { end, only } = textAt(first, here), close = at(/[ \t\n]*\)"/y, end)
    if (!close || !only || /\)[^]*["$`]/.test(command.slice(first, end)) || !toMessage(command.slice(start, i), false)) return undefined // the shell of macOS takes the first `)` in the text for the end of `$(`
    cut(i, end + close[0].length, '"text"'); return end + close[0].length
  }
  try {
    let start = 0, open = 0 // start: of the simple command; open: groups
    const here: { m: RegExpExecArray; read: boolean }[] = []
    for (let i = 0; i < command.length;) {
      const c = command[i]!, before = command[i - 1] ?? ' '
      if (c === '\n') {
        i++
        for (const { m, read } of here.splice(0)) { const { end, only } = textAt(i, m); if (read && only) cut(i, end); i = Math.min(end + 1, command.length) }
        start = i
      } else if (c === '#' && /[\s;&|()<>]/.test(before)) { if (/[)<>]/.test(before)) throw new Odd(); const e = command.indexOf('\n', i); i = e < 0 ? command.length : e }
      else if (c === '<' && command[i + 1] === '<') { const m = at(HERE, i); if (!m) throw new Odd(); here.push({ m, read: toMessage(command.slice(start, i), true) }); i += m[0].length }
      else if (c === ')' && --open < 0) throw new Odd()
      else if (';|()'.includes(c) || (c === '&' && !/[<>]/.test(before))) { if (c === '(') open++; start = ++i }
      else {
        const next = message(i, start) ?? step(i)
        if (here.length && command.slice(i, next).includes('\n')) throw new Odd() // shells differ in where the text starts then
        i = next
      }
    }
    if (here.length) throw new Odd()
  } catch (e) { if (e instanceof Odd) return command; throw e }
  return out + command.slice(kept)
}
