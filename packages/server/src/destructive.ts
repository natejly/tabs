/** A tripwire, not a sandbox: obvious delete/reset/force shapes in a shell command. A clever command can slip past; the approval modes still apply. */
// ponytail: no ${VAR} expansion, aliases, functions, here-docs or process substitution; $(...) is paren-counted without quote awareness. Wrapper operands that cannot be read fail closed (see peel); interpreters and script files are out of reach (docs/security/command-limits-2026-12-20.md).

/** Tokenise into simple commands (argv lists); quotes are removed, $(...) and backticks are parsed as their own commands. */
/** One simple command; `from` = the simple command whose output pipes into it, `dyn` = a $(...) or backtick sits in it (its words are not all literal). */
export type Argv = string[] & { from?: Argv; dyn?: boolean }
export const parse = (s: string): Argv[] => {
  const out: Argv[] = []
  let cur: Argv = [], w = '', has = false, last: Argv | undefined, pipeNext = false
  const word = () => { if (has) cur.push(w); w = ''; has = false }
  const cmd = () => { word(); if (cur.length) { if (pipeNext && last) cur.from = last; pipeNext = false; out.push(cur); last = cur }; cur = [] }
  const subst = (i: number, close: string): number => {
    cur.dyn = true
    let d = 1, j = i
    for (; j < s.length; j++) {
      if (close === '`') { if (s[j] === '\\') j++; else if (s[j] === '`') break }
      else if (s[j] === '(') d++
      else if (s[j] === ')' && --d === 0) break
    }
    out.push(...parse(s.slice(i, j)))
    return j + 1
  }
  for (let i = 0; i < s.length;) {
    const c = s[i]
    if (c === '\\') { if (s[i + 1] !== '\n') { w += s[i + 1] ?? ''; has = true } i += 2 }
    else if (c === "'") { const e = s.indexOf("'", i + 1), end = e < 0 ? s.length : e; w += s.slice(i + 1, end); has = true; i = end + 1 }
    else if (c === '$' && s[i + 1] === "'") {
      let j = i + 2
      has = true
      for (; j < s.length && s[j] !== "'"; j++) {
        if (s[j] !== '\\') { w += s[j]; continue }
        j++
        const m = /^(x[0-9a-fA-F]{1,2}|[0-7]{1,3})/.exec(s.slice(j, j + 4))
        if (m) { w += String.fromCharCode(m[1][0] === 'x' ? parseInt(m[1].slice(1), 16) : parseInt(m[1], 8)); j += m[1].length - 1 }
        else w += ({ n: '\n', t: '\t' } as Record<string, string>)[s[j]] ?? s[j] ?? ''
      }
      i = j + 1
    } else if (c === '"') {
      has = true
      for (i++; i < s.length && s[i] !== '"';) {
        if (s[i] === '\\' && '"\\$`'.includes(s[i + 1] ?? 'x')) { w += s[i + 1]; i += 2 }
        else if (s[i] === '$' && s[i + 1] === '(') i = subst(i + 2, ')')
        else if (s[i] === '`') i = subst(i + 1, '`')
        else w += s[i++]
      }
      i++
    } else if (c === '$' && s[i + 1] === '(') { has = true; i = subst(i + 2, ')') }
    else if (c === '`') { has = true; i = subst(i + 1, '`') }
    else if (c === '#' && !has) { while (i < s.length && s[i] !== '\n') i++ }
    else if (c === '&' && (/[<>]$/.test(w) || s[i + 1] === '>') && s[i + 1] !== '&') { w += c; has = true; i++ } // `2>&1`, `>&2`, `&>f`: redirect words, not a background `&`
    else if (';&|\n()'.includes(c)) { cmd(); pipeNext = c === '|' && s[i + 1] !== '|' && s[i - 1] !== '|' && !!last; i++ }
    else if ((c === '{' || c === '}') && !has && (i + 1 >= s.length || /[\s;]/.test(s[i + 1]))) { cmd(); i++ }
    else if (/\s/.test(c)) { word(); i++ }
    else { w += c; has = true; i++ }
  }
  cmd()
  return out
}

const ASSIGN = /^[A-Za-z_]\w*=/
const GLOB = /[*?[]|^\{\}$/
const NAMES = new Set(['rmdir', 'shred', 'truncate', 'trash', 'srm', 'newfs_apfs', 'newfs_hfs', 'fdisk', 'gdisk', 'parted', 'wipefs', 'tmutil', 'killall', 'pkill', 'shutdown', 'reboot', 'halt', 'poweroff'])
const SQL_CLIENTS = new Set(['psql', 'mysql', 'sqlite3', 'mariadb', 'duckdb', 'clickhouse-client'])
const SQL = /\bDROP\s+(?:TABLE|DATABASE|SCHEMA)\b|\bTRUNCATE\b|\bDELETE\s+FROM\b(?![^;]*\bWHERE\b)/i

const base = (x: string) => x.replace(/^.*\//, '')
const short = (x: string, set: string) => /^-[^-]/.test(x) && [...x.slice(1)].some((c) => set.includes(c))
const isFlag = (x: string) => x.startsWith('-')

const rm = (args: string[]): boolean => {
  const ops: string[] = []
  let opts = true
  for (const x of args) {
    if (opts && x === '--') opts = false
    else if (opts && x.startsWith('--')) { if (/^--(?:recursive|force|no-preserve-root)/.test(x)) return true }
    else if (opts && isFlag(x) && x.length > 1) { if (short(x, 'rRf')) return true }
    else ops.push(x)
  }
  return ops.length > 1 || ops.some((o) => GLOB.test(o) || o === '/' || /^(?:~|\$HOME)\/?$/.test(o))
}

const git = (a: string[]): boolean => {
  while (a.length && isFlag(a[0])) a = a.slice(['-C', '-c'].includes(a[0]) ? 2 : 1)
  const [sub, ...r] = a
  if (sub === 'push') return r.some((x) => /^--(?:force|delete|mirror)/.test(x) || short(x, 'fd') || /^\+|^:./.test(x))
  if (sub === 'reset') return r.includes('--hard')
  if (sub === 'clean') return r.some((x) => x === '--force' || short(x, 'fdx'))
  if (sub === 'branch') return r.some((x) => short(x, 'D')) || (r.some((x) => x === '--delete' || short(x, 'd')) && r.some((x) => x === '--force' || short(x, 'f')))
  if (sub === 'checkout' || sub === 'restore') return r.some((x) => x === '.' || GLOB.test(x))
  if (sub === 'stash') return r[0] === 'drop' || r[0] === 'clear'
  if (sub === 'update-ref') return r.some((x) => short(x, 'd'))
  if (sub === 'reflog') return r[0] === 'expire' || r[0] === 'delete'
  if (sub === 'gc') return r.some((x) => x.startsWith('--prune'))
  if (sub === 'worktree') return r[0] === 'remove' || r[0] === 'prune'
  return sub === 'filter-branch'
}

const docker = (a: string[]): boolean => {
  const [s, t] = a.filter((x) => !isFlag(x))
  const fl = (set: string, long: string) => a.some((x) => x === long || short(x, set))
  if (s === 'system' || s === 'container' || s === 'volume') return t === 'prune' || (s === 'volume' && t === 'rm') || (s === 'container' && t === 'rm' && fl('f', '--force'))
  if (s === 'image') return t === 'prune' && fl('a', '--all')
  return s === 'rm' && fl('f', '--force')
}

/**
 * Wrapper programs that run another program: the one table every command check reads (destructive floors, the Bot computer policy, session Always-allow keys, the Claude Code rules).
 * `val` = flags that take the next word as a value; `pos` = positional operands before the program (timeout's duration, flock's file, taskset's mask, chrt's priority).
 * `plain` wrappers change nothing about what the inner program is judged as; sudo, doas, exec, xargs, busybox and xcrun are programs with rules of their own in some callers.
 */
export const WRAPPERS: Record<string, { val?: RegExp; pos?: number; plain: boolean }> = {
  env: { val: /^(-[uCSP]|--(unset|chdir|split-string|default-signal|ignore-signal|block-signal))$/, plain: true },
  command: { plain: true }, builtin: { plain: true }, nohup: { plain: true }, time: { val: /^(-[fo]|--(format|output))$/, plain: true },
  nice: { val: /^(-n|--adjustment)$/, plain: true }, ionice: { val: /^(-[cnpPu]|--(class|classdata|pid|pgid|uid))$/, plain: true },
  timeout: { val: /^(-[sk]|--(signal|kill-after))$/, pos: 1, plain: true }, stdbuf: { val: /^(-[ioe]|--(input|output|error))$/, plain: true },
  caffeinate: { val: /^-[tw]$/, plain: true }, watch: { val: /^(-[nwc]|--(interval|color))$/, plain: true }, arch: { val: /^(-arch|-[ed])$/, plain: true },
  setsid: { plain: true }, flock: { val: /^(-[wE]|--(timeout|wait|conflict-exit-code))$/, pos: 1, plain: true }, taskset: { val: /^(-c|--cpu-list)$/, pos: 1, plain: true },
  chrt: { pos: 1, plain: true }, unbuffer: { plain: true }, chronic: { plain: true },
  sudo: { val: /^(-[ughpCrtUDRT]|--(user|group|host|prompt|close-from|role|type|other-user|chdir|chroot|command-timeout))$/, plain: false },
  doas: { val: /^-[uC]$/, plain: false }, exec: { val: /^-a$/, plain: false }, busybox: { plain: false }, xcrun: { val: /^(-?-sdk|-?-toolchain|--log)$/, plain: false },
  xargs: { val: /^(-[nIPLdsEa]|--(max-args|replace|max-procs|max-lines|delimiter|max-chars|eof|arg-file))$/, plain: false },
}
const G_NAMES = ['timeout', 'nice', 'env', 'stdbuf', 'nohup', 'xargs', 'time', 'command']
for (const k of G_NAMES) WRAPPERS[`g${k}`] = WRAPPERS[k]! // Homebrew coreutils and findutils spell these with a g
/** Programs that run a command line whose grammar peel does not read (su -c, chroot dir cmd, parallel :::...): the inner command is never known, so they are opaque and peel reports them unsure. */
export const OPAQUE_RUNNERS = ['su', 'pkexec', 'runuser', 'script', 'strace', 'parallel', 'unshare', 'nsenter', 'chroot', 'systemd-run', 'sandbox-exec', 'ssh', 'entr']
for (const k of OPAQUE_RUNNERS) WRAPPERS[k] = { plain: false }
/** Shell keywords that can stand in front of a command (`then rm -rf ~`, `! rm x`, `do ...`, `{ ...`): the command after them is what runs. `time` is a wrapper, not listed. */
const SHELL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', '!', 'coproc', '{', '}'])
export const dropKeywords = (a: string[]): void => { while (a.length && SHELL_KEYWORDS.has(a[0]!)) a.shift() }
/** The script word of a shell `-c` (flags like `-lc`, then an optional `--`); undefined when there is none. */
export const shellScript = (args: string[]): string | undefined => {
  const i = args.findIndex((x) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x))
  if (i < 0) return undefined
  const j = args[i + 1] === '--' ? i + 2 : i + 1
  return j < args.length ? args[j] : undefined
}
export const PLAIN_WRAPPERS: ReadonlySet<string> = new Set(Object.keys(WRAPPERS).filter((k) => WRAPPERS[k].plain))
export const SHELL_NAMES = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh']
/** Long wrapper flags that take no value; any other long flag without `=` might, so it is unreadable. */
const LONG_BOOL = /^--(?:login|shell|stdin|background|foreground|non-interactive|preserve-env|preserve-groups|set-home|askpass|validate|reset-timestamp|remove-timestamp|ignore-environment|null|debug|verbose|preserve-status|quiet|version|help|no-[\w-]+|ignore-[\w-]+|ctty|fork|wait|show|find)$/
const XCRUN_NOEXEC = /^(?:-f|--find|--show-sdk-\w+|--show-toolchain-path|--kill-cache|--version|-h|--help)$/
export type Peeled = { rest: string[]; wraps: string[]; envs: string[]; unsure?: string; noExec?: true; envUnsafe?: true }
/**
 * Strip VAR=x prefixes and wrapper programs (any path spelling, case-folded, with their flags, flag values and positional operands) from one simple command.
 * Fails closed: `unsure` names the wrapper whose operands cannot be told apart from the program (an unknown long flag, `chrt -p`, `flock -c`, a `env -S` that holds more than one command).
 * `noExec`: the wrapper only prints (`command -v`, `xcrun --find`). `envUnsafe`: env -S/-P/-C/-u (runs another command line, changes the lookup path or directory, hides a variable). `names` picks which wrappers count (default all).
 */
export function peel(argv: string[], names?: ReadonlySet<string>): Peeled {
  const a = [...argv], wraps: string[] = [], envs: string[] = []
  let envUnsafe = false
  const out = (extra: Partial<Peeled> = {}): Peeled => ({ rest: a, wraps, envs, ...(envUnsafe ? { envUnsafe: true as const } : {}), ...extra })
  for (let depth = 0; ; depth++) {
    if (depth > 12) return out({ unsure: 'wrappers nested too deep' }) // a fixed point not reached: fail closed
    while (a.length && (ASSIGN.test(a[0]) || SHELL_KEYWORDS.has(a[0]))) { if (SHELL_KEYWORDS.has(a[0])) a.shift(); else envs.push(a.shift()!) }
    const w0 = a.length ? base(a[0]).toLowerCase() : ''
    const w = G_NAMES.some((k) => w0 === `g${k}`) ? w0.slice(1) : w0 // gtimeout is timeout
    const spec = Object.hasOwn(WRAPPERS, w0) && (!names || names.has(w0)) ? WRAPPERS[w0] : undefined
    if (!spec) break
    wraps.push(a.shift()!)
    if (OPAQUE_RUNNERS.includes(w)) return out({ unsure: w })
    let pos = spec.pos ?? 0
    const eat = (): void => { while (pos > 0 && a.length && !isFlag(a[0])) { pos--; a.shift() } }
    while (a.length) {
      const x = a[0]
      if (ASSIGN.test(x) && (w === 'env' || w === 'sudo' || w === 'doas')) { envs.push(a.shift()!); continue }
      if (!isFlag(x)) { if (pos > 0) { if (w === 'chrt' && !/^\d+$/.test(x)) return out({ unsure: 'chrt' }); eat(); continue } break }
      a.shift()
      if (x === '--') { eat(); break }
      if (w === 'command' && /^-[vV]/.test(x)) return out({ noExec: true })
      if (w === 'xcrun' && XCRUN_NOEXEC.test(x)) return out({ noExec: true })
      if (w === 'flock' && /^-[a-zA-Z]*c$/.test(x)) return out({ unsure: 'flock -c' })
      if (w === 'chrt' && /^-[a-zA-Z]*p/.test(x)) return out({ unsure: 'chrt -p' })
      let value: string | undefined // the word a value flag takes
      if (x.startsWith('--')) {
        if (x.includes('=')) value = x.slice(x.indexOf('=') + 1)
        else if (spec.val?.test(x)) value = a.shift() ?? ''
        else if (!LONG_BOOL.test(x)) return out({ unsure: `${w} ${x.slice(0, 40)}` })
      } else if (spec.val?.test(x)) value = a.shift() ?? ''
      else {
        // bundled short flags: the first value flag takes the rest of the word as its value, or the next word when it ends the bundle
        for (let k = 1; k < x.length; k++) {
          if (!spec.val?.test(`-${x[k]}`)) continue
          value = k === x.length - 1 ? (a.shift() ?? '') : x.slice(k + 1)
          break
        }
      }
      if (w === 'taskset' && /^(?:-[a-zA-Z]*c|--cpu-list)/.test(x)) pos = 0
      if (w === 'env') {
        if (/^-[a-zA-Z]*[SPCu]/.test(x) || /^--(split-string|chdir|unset|path)\b/.test(x)) envUnsafe = true
        if (/^-[a-zA-Z]*S/.test(x) || /^--split-string\b/.test(x)) { // the value is a command line: its words come next
          const cmds = parse(value ?? '')
          if (cmds.length > 1) return out({ unsure: 'env -S' })
          a.unshift(...(cmds[0] ?? []))
        }
      }
    }
    if (w === 'watch' && a.length === 1 && /\s/.test(a[0])) { // watch hands its command to `sh -c`: its words are peeled again (`watch "nice rm -rf ~"`)
      const cmds = parse(a[0])
      if (cmds.length !== 1) return out({ unsure: 'watch' })
      a.splice(0, 1, ...cmds[0])
    }
  }
  return out()
}

/** Program and args of one simple command with redirections, VAR=x prefixes and wrappers (sudo, env, xargs...) stripped. `unsure`: the wrapper operands or the program word cannot be read, so callers treat the command as a hit. */
const REDIR = /^(?:\d*|&)[<>]/
export const unwrap = (argv: Argv | string[]): { name: string; args: string[]; unsure?: string; here?: string; from?: Argv; dyn?: boolean; stdinFrom?: true } | undefined => {
  const a: string[] = []
  let stdinFrom = false // `< file`, `0<file`, `<(...)`: the shell's program is read from somewhere that is not in the command line
  let here: string | undefined // the text of a `<<<` here-string: a shell reading stdin runs it
  // ponytail: redirections are dropped by shape, so a quoted '>' operand is dropped too
  for (let k = 0; k < argv.length; k++) {
    const h = /^\d*<<<(.*)$/s.exec(argv[k])
    if (h) here = h[1] || (k + 1 < argv.length ? argv[++k] : '')
    else if (!REDIR.test(argv[k])) a.push(argv[k])
    else if (/^\d*<(?!<)/.test(argv[k]) || (k === argv.length - 1 && /^\d*<$/.test(argv[k]))) { stdinFrom = true; if (/^\d*<$/.test(argv[k])) k++ }
    else if (/^(?:\d*|&)[<>]+[&|]?$/.test(argv[k])) k++
  }
  const p = peel(a)
  if (p.unsure) return { name: '', args: [], unsure: p.unsure }
  if (p.noExec || !p.rest.length) return undefined
  const name = base(p.rest[0]).toLowerCase()
  if (!name || /[$*?\s;&|<>()`]/.test(p.rest[0])) return { name: '', args: [], unsure: 'program word' } // `$X -rf ~`, `$(echo rm) x`, `/bin/r?`: what runs is not known
  const args = p.rest.slice(1)
  if (p.wraps.some((x) => /^g?xargs$/.test(base(x).toLowerCase()))) args.push('*') // appended paths are unknown and many: treated as a glob
  return { name, args, ...(here !== undefined ? { here } : {}), ...((argv as Argv).from ? { from: (argv as Argv).from } : {}), ...((argv as Argv).dyn ? { dyn: true } : {}), ...(stdinFrom ? { stdinFrom: true as const } : {}) }
}

/** Programs that run a command of their own after a flag: find (-exec, -execdir, -ok, -okdir, ended by `;` or `{} +`), fd (-x, -X, --exec, --exec-batch: the rest of the line or `;`). One list for the floors, forge rules and the Bot computer policy. */
const EXEC_FLAG: Record<string, RegExp> = { find: /^-(?:exec|execdir|ok|okdir)$/, fd: /^(?:-[xX]|--exec(?:-batch)?)$/, fdfind: /^(?:-[xX]|--exec(?:-batch)?)$/ }
/** The commands a find/fd call runs, each as an argv; `open`: one has no terminator (find would refuse it: the parse is uncertain, so callers fail closed). undefined when the program is not one of these or runs nothing. */
export const execRuns = (name: string, args: string[]): { cmds: string[][]; open: boolean } | undefined => {
  const flag = Object.hasOwn(EXEC_FLAG, name) ? EXEC_FLAG[name] : undefined
  if (!flag) return undefined
  const cmds: string[][] = []
  let open = false
  args.forEach((x, i) => {
    if (!flag.test(x)) return
    const sub = args.slice(i + 1)
    const end = name === 'find' ? sub.findIndex((y, j) => y === ';' || (y === '+' && sub[j - 1] === '{}')) : sub.indexOf(';')
    if (end < 0 && name === 'find') open = true
    cmds.push(end < 0 ? sub : sub.slice(0, end))
  })
  return cmds.length ? { cmds, open } : undefined
}

/**
 * The program text a shell runs, when it is not an argument: `-c` script, a `<<<` here-string, or a pipe from echo/printf. `open`: that text is not literal ($, `...`, a command's output), so it cannot be judged.
 * undefined: a script file operand, or nothing is fed to it.
 */
export const shellProgram = (u: { args: string[]; here?: string; from?: Argv; dyn?: boolean; stdinFrom?: true }): { text: string; open?: true } | undefined => {
  const sc = shellScript(u.args)
  if (sc !== undefined) return u.dyn ? { text: sc, open: true } : { text: sc } // a `$(...)` beside the script text: the words that run are not all literal
  const stdin = u.args.some((x) => /^-[a-zA-Z]*s[a-zA-Z]*$/.test(x))
  const operands = u.args.filter((x, i) => !isFlag(x) && !/^[-+][oO]$/.test(u.args[i - 1] ?? '')) // `-o pipefail` is a flag value
  if (operands.length && !stdin) return undefined
  const lit = (t: string, dyn?: boolean) => (dyn || /[$`]/.test(t) ? { text: t, open: true as const } : { text: t })
  if (u.here !== undefined) return lit(u.here, u.dyn)
  if (u.stdinFrom) return { text: '', open: true } // `sh < file`, `sh <(cmd)`: the program is a file or a command's output
  if (!u.from) return undefined
  const f = unwrap(u.from)
  if (f && !f.unsure && (f.name === 'echo' || (f.name === 'printf' && !f.args.some((x) => x.includes('%')))) && !f.from) return lit(f.args.filter((x) => !/^-[neE]+$/.test(x)).join(f.name === 'echo' ? ' ' : ''), u.from.dyn)
  return { text: '', open: true }
}

const HEREDOC = /^<<(-?)[ \t]*(?:'(\w+)'|"(\w+)"|\\([A-Za-z_]\w*)|([A-Za-z_]\w*))(?=[\s;&|)<>]|$)/
const DATA_READER = /^(python[\d.]*|node|ruby|perl|cat|tee)$/ // programs that read stdin as data, not as shell
/** Does the heredoc on this line feed a data-reading program? `before` is the line text up to the `<<`; env, VAR=x and a path prefix are looked through. */
const readsAsData = (before: string): boolean => {
  const w = parse(before).at(-1)?.slice() ?? []
  for (;;) {
    while (w.length && ASSIGN.test(w[0])) w.shift()
    if (base(w[0] ?? '') !== 'env') break
    w.shift()
    while (w.length && (isFlag(w[0]) || ASSIGN.test(w[0]))) w.shift()
  }
  return DATA_READER.test(base(w[0] ?? ''))
}
/**
 * A shell command with the body of every inert heredoc removed, so the floor and owner-data checks scan what runs, not text the program only reads. A body is inert only when it is
 * terminated, its tag is quoted (or it has no `$` or backtick for the shell to expand), a DATA_READER reads it and nothing pipes it onward; anything else is kept whole.
 * ponytail: a `<<` inside `$(...)` within double quotes is not seen, so that body is kept (scanned, never wrongly skipped).
 */
export function stripInertHeredocs(cmd: string): string {
  if (!cmd.includes('<<')) return cmd
  type Op = { tag: string; dash: boolean; quoted: boolean; before: string; at: number }
  let out = '', from = 0, q = '', lineStart = 0
  let ops: Op[] = []
  for (let i = 0; i < cmd.length;) {
    const c = cmd[i]
    if (q) {
      if (c === '\\' && q !== "'") i += 2
      else { if (c === (q === "$'" ? "'" : q)) q = ''; i++ }
    } else if (c === '\\') i += 2
    else if (c === "'" || c === '"') { q = c; i++ }
    else if (c === '$' && cmd[i + 1] === "'") { q = "$'"; i += 2 }
    else if (c === '#' && (i === 0 || /[\s;&|(]/.test(cmd[i - 1]))) { const e = cmd.indexOf('\n', i); i = e < 0 ? cmd.length : e }
    else if (c === '<' && cmd[i + 1] === '<' && cmd[i - 1] !== '<' && cmd[i + 2] !== '<') {
      const m = HEREDOC.exec(cmd.slice(i))
      if (m) ops.push({ tag: m[2] ?? m[3] ?? m[4] ?? m[5], dash: m[1] === '-', quoted: m[5] === undefined, before: cmd.slice(lineStart, i), at: i + m[0].length })
      i += m ? m[0].length : 2
    } else if (c === '\n') {
      lineStart = ++i
      if (!ops.length) continue
      const nl = i - 1
      let pos = i // where the next body starts
      for (const op of ops) {
        let p = pos, end = -1
        while (p <= cmd.length) { // the first line that is exactly the tag (`<<-` also allows leading tabs, which `<<` and spaces do not)
          const e = cmd.indexOf('\n', p), line = cmd.slice(p, e < 0 ? cmd.length : e)
          if ((op.dash ? line.replace(/^\t+/, '') : line) === op.tag) { end = p + line.length; break }
          if (e < 0) break
          p = e + 1
        }
        if (end < 0) { pos = i = cmd.length; break } // unterminated: bash reads to the end, everything stays
        const rest = cmd.slice(op.at, nl) // what else the command line does with it: a pipe, a process substitution or a continued line hands it to another program
        if (readsAsData(op.before) && (op.quoted || !/[$`]/.test(cmd.slice(pos, p))) && !/(^|[^|])\|(?!\|)|[<>]\(|\\$/.test(rest)) { out += cmd.slice(from, pos); from = end }
        pos = end + 1
        i = end
      }
      ops = []
    } else i++
  }
  return out + cmd.slice(from)
}

/** `git push` with a force in any spelling (-f, --force*, an abbreviated --force-w, +refspec) or `git reset --hard`; `args` are the argv after `git`. */
export const gitForceOrReset = (args: string[]): boolean => {
  let i = 0
  while (i < args.length && isFlag(args[i])) i += /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i]) ? 2 : 1
  const sub = args[i], r = args.slice(i + 1)
  if (sub === 'reset') return r.includes('--hard')
  if (sub !== 'push') return false
  return r.some((x) => {
    if (/^-[a-zA-Z]*[fd]/.test(x) && !x.startsWith('--')) return true // -d is --delete
    if (/^[+:][^\s+:]/.test(x)) return true // +ref forces, :ref deletes the remote ref
    if (x === '--delete' || x === '--mirror') return true
    if (!x.startsWith('--')) return false
    const o = x.split('=')[0]
    return o.startsWith('--force') || (o.length >= 4 && ['--force', '--force-with-lease', '--force-if-includes'].some((f) => f.startsWith(o)))
  })
}

/** An interpreter given its program inline (`python -c`, `node -e`, `perl -e`, `ruby -e`, `osascript -e`): the code is not parsed, so any word that deletes or erases is a hit (fail closed). */
const INLINE = /^(python[\d.]*|node|nodejs|deno|bun|ruby|perl|php|lua|osascript|swift|pwsh|powershell)$/
const INLINE_FLAG = /^(?:-[a-zA-Z]*[ceEpr]|--eval|--print|--command|--execute|-Command)$/
const DELETES = /\b(?:rmtree|rm_rf|rm_r|rmSync|rmdirSync|rmdir|unlink\w*|remove\w*|delete\w*|trash\w*|erase\w*|shutil|rimraf|shell\s+script|rm\s+-|unlinkSync|truncate|fs\.rm|File\.delete|Remove-Item|system|exec\w*|spawn\w*|popen|subprocess|child_process|os\.system|`)/i
export const inlineCodeDeletes = (name: string, args: string[]): boolean => INLINE.test(name) && args.some((x, i) => i > 0 && INLINE_FLAG.test(args[i - 1]) && DELETES.test(x))

const check = (argv: string[]): boolean => {
  const u = unwrap(argv)
  if (!u) return false
  if (u.unsure) return true // fails closed: a floor hit
  const { name, args } = u
  if (SHELL_NAMES.includes(name)) {
    const sp = shellProgram(u)
    return !!sp && (!!sp.open || parse(sp.text).some(check))
  }
  if (name === 'eval') return parse(args.join(' ')).some(check)
  if (inlineCodeDeletes(name, args)) return true
  const ex = execRuns(name, args)
  if (ex && (ex.open || ex.cmds.some(check))) return true
  if (NAMES.has(name) || name.startsWith('mkfs')) return true
  if (name === 'rm') return rm(args)
  if (name === 'find') return args.includes('-delete')
  if (name === 'git') return git(args)
  if (name === 'dd') return args.some((x) => x.startsWith('of='))
  if (name === 'rsync') return args.some((x) => /^--(?:del|remove|delete|remove-source-files|remove-sent-files)/.test(x))
  if (name === 'diskutil') return args.some((x) => /^(?:erase|secureErase|partition|repartition|reformat|zeroDisk|randomDisk|appleRAID|coreStorage)/i.test(x)) || (args[0]?.toLowerCase() === 'apfs' && /^(?:delete|erase)/i.test(args[1] ?? ''))
  if (name === 'launchctl') return args.some((x) => /^(?:remove|unload|bootout|disable|kill)$/.test(x))
  if (['chmod', 'chown', 'chgrp'].includes(name)) return args.some((x) => x === '--recursive' || short(x, 'R')) && args.some((x) => /^(?:\/|~|\$HOME)\/?$/.test(x))
  if (name === 'docker') return docker(args)
  if (name === 'kill') return args.some((x, i) => /^-(?:9|KILL|SIGKILL)$/i.test(x) || ((x === '-s' || x === '-n') && /^(?:9|KILL|SIGKILL)$/i.test(args[i + 1] ?? '')))
  if (SQL_CLIENTS.has(name) || /^(?:DROP|TRUNCATE|DELETE)$/i.test(name)) return SQL.test([name, ...args].join(' '))
  return false
}

/** A shell command that pulls a page into its output (curl or wget at command position, after a pipe, `;`, `&`, `(` or `$(`): the output is a stranger's words and taints the turn. */
// ponytail: indirect fetchers (python, node, gh api, git, package managers) and obfuscation slip past; widen only with a measured miss, since every hit costs the owner a card.
export const FETCHES_OUTSIDE = /(?:^|[|;&(`]|\$\()\s*(?:sudo\s+)?(?:curl|wget)\b/i

export const isDestructive = (cmd: string): boolean => parse(cmd).some(check)

/** Writes through a `>` redirect (not `>>`, not fd dups, not the /dev sinks) anywhere unquoted in `s`, including inside $(...) and backticks. */
const overwritesByRedirect = (s: string): boolean => {
  const st: string[] = [] // open contexts: ' " ` (
  for (let i = 0; i < s.length; i++) {
    const c = s[i], q = st[st.length - 1]
    if (q === "'") { if (c === "'") st.pop(); continue }
    if (c === '\\') { i++; continue }
    if (q === '"' && c === '"') { st.pop(); continue }
    if (q === '`' && c === '`') { st.pop(); continue }
    if (c === '$' && s[i + 1] === '(') { st.push('('); i++; continue }
    if (c === '`') { st.push('`'); continue }
    if (q === '"') continue
    if (c === "'" || c === '"') st.push(c)
    else if (c === '(') st.push('(')
    else if (c === ')' && q === '(') st.pop()
    else if (c === '>') {
      if (s[i + 1] === '>') { i++; continue } // append
      if (s[i + 1] === '&') { i++; if (/^\s*(?:\d+-?|-)(?![^\s;&|)])/.test(s.slice(i + 1))) continue } // 2>&1 and >&2 are fd dups; >&file writes a file
      else if (s[i + 1] === '|') i++
      const m = /^\s*([^\s;&|<>()]*)/.exec(s.slice(i + 1))
      if (!/^\/dev\/(?:null|stdout|stderr|tty)$/.test((m?.[1] ?? '').replace(/['"\\]/g, ''))) return true
    }
  }
  return false
}

const unlessNoClobber = (a: string[]) => !a.some((x) => x === '--no-clobber' || (/^-[^-]/.test(x) && short(x, 'n')))

const clobber = (argv: string[]): boolean => {
  const u = unwrap(argv)
  if (!u) return false
  if (u.unsure) return true // fails closed: a floor hit
  const { name, args } = u
  if (SHELL_NAMES.includes(name)) {
    const sp = shellProgram(u)
    return !!sp && (!!sp.open || clobbersFiles(sp.text))
  }
  if (name === 'eval') return clobbersFiles(args.join(' '))
  const ex = execRuns(name, args)
  if (ex && (ex.open || ex.cmds.some(clobber))) return true
  if (name === 'rm' || name === 'unlink' || name === 'truncate') return true
  if (name === 'mv' || name === 'cp') return unlessNoClobber(args)
  if (name === 'tee') return !args.some((x) => x === '--append' || short(x, 'a'))
  if (name === 'sed' || name === 'perl') return args.some((x) => x === '--in-place' || x.startsWith('--in-place=') || (/^-[^-]/.test(x) && short(x, 'i')))
  if (name === 'ln') return args.some((x) => x === '--force' || short(x, 'f'))
  return false
}

/** Ask first only: the stricter tripwire. Any shell command that deletes or overwrites a file, even one plain file (`rm x`, `mv a b`, `echo > f`), not just the bulk/force shapes of `isDestructive`. */
// ponytail: mv/cp/`>` cannot tell an existing target from a new one (the Mac's disk is not ours), so they all count; -n, `>>` and /dev sinks are the escapes. Not covered: interpreters (python, node, osascript), scripts, git rm, rsync, install, `>|` and `>&file` split by the tokeniser, ${VAR} and aliases.
export const clobbersFiles = (cmd: string): boolean => overwritesByRedirect(cmd) || parse(cmd).some(clobber)

// ---- `gh|glab|tea api`: reading vs writing, in every flag spelling (`-X PUT`, `-XPUT`, `--method=PUT`, `-fa=b`, `-Fa=b`, `--field=a=@f`, `--input=f`) ----
const GET = /^get$/i
/** Args after `api`: does any flag make it a write (non-GET method, or request fields / a request body)? */
export const apiWriteFlags = (a: string[]): boolean =>
  a.some((x, i) => (x === '-X' || x === '--method') && !GET.test(a[i + 1] ?? ''))
  || a.some((x) => (/^-X./.test(x) && !/^-X(get)$/i.test(x)) || (/^--method=/.test(x) && !/^--method=get$/i.test(x)) || /^(-f|-F)./.test(x) || /^(-f|-F|--field|--raw-field|--input)$/.test(x) || /^(--field|--raw-field|--input)=/.test(x))
const API_BARE = new Set(['--paginate', '--silent', '-i', '--include', '--slurp'])
const API_VAL = new Set(['--jq', '-q', '--template', '-t', '--cache'])
/**
 * Allowlist: `api` is a pure read only with one endpoint, a GET (explicit or default) and these flags. Any other flag (-f/-F/--input, -H, --hostname, -R, a method other than GET in any spelling) is not.
 * `a` = the args after `api`.
 */
export function apiReadOnly(a: string[]): boolean {
  let endpoints = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    if (x === '-X' || x === '--method') { if (!GET.test(a[++i] ?? '')) return false; continue }
    if (/^-XGET$/i.test(x) || /^--method=get$/i.test(x) || API_BARE.has(x)) continue
    if (API_VAL.has(x)) { if (a[++i] === undefined) return false; continue }
    if (/^--(jq|template|cache)=/.test(x)) continue
    if (x.startsWith('-') || x.startsWith('@')) return false
    if (++endpoints > 1) return false
  }
  return true
}
/** Flags of the forge CLIs whose next word is a value, not the subcommand (`gh pr -R o/r merge`). */
export const FORGE_VALUE_FLAGS = new Set(['-R', '--repo', '--login', '--remote', '-H', '--hostname', '-l', '--org', '--organization', '--project', '-p'])
/**
 * The words after the first occurrence of a group (`pr`, `mr`, `pulls`...) with the values of known value flags skipped, so `gh pr -R o/r merge 5` reads as [merge, 5].
 * `odd` is true when a flag that is not a known value flag sits before the first word (it might take a value we cannot tell apart from the verb).
 */
export function wordsAfter(a: string[], groups: string[]): { words: string[]; odd: boolean } | undefined {
  const g = a.findIndex((x) => groups.includes(x))
  if (g < 0) return undefined
  const words: string[] = []
  let odd = false
  for (let i = g + 1; i < a.length; i++) {
    const x = a[i]!
    if (x.startsWith('-')) {
      const name = x.split('=')[0]!
      if (FORGE_VALUE_FLAGS.has(name)) { if (!x.includes('=')) i++ } else if (!words.length) odd = true
      continue
    }
    words.push(x)
  }
  return { words, odd }
}
/** An API write to a merge endpoint or mutation (gh, GitLab, Gitea/Forgejo, Azure REST). `a` = args after `api` (or `rest` for az). */
export const apiMergeWrite = (a: string[]): boolean =>
  (apiWriteFlags(a) || a.some((x, i) => /^(-m|--method)$/.test(x) && /^(put|post|patch)$/i.test(a[i + 1] ?? '')) || a.some((x) => /^--method=(put|post|patch)$/i.test(x)))
  && a.some((x) => /\/(pulls|merge_requests|pullrequests)\/\d+\/(merge|rebase)\b|\/merge-upstream\b|mergePullRequest|enablePullRequestAutoMerge|merge_when_pipeline_succeeds|auto_merge|\/pullrequests\/\d+/i.test(x))
/** `az devops invoke` with a write verb (`--http-method PATCH`): can complete a pull request or change anything the REST API can. */
export const azInvokeWrite = (a: string[]): boolean => a.some((x, i) => (x === '--http-method' && /^(put|post|patch|delete)$/i.test(a[i + 1] ?? '')) || /^--http-method=(put|post|patch|delete)$/i.test(x))
/** A GraphQL call whose query or body comes from a file, so the mutation cannot be inspected (`-F query=@q.graphql`, `--input q.json`). `a` = args after `api`. */
export const graphqlFromFile = (a: string[]): boolean => a.includes('graphql') && (a.some((x) => /^--input(=|$)/.test(x)) || a.some((x, i) => (/^(-F|-f|--field|--raw-field)$/.test(x) && /(^|=)@/.test(a[i + 1] ?? '')) || /^(-F|-f).*=@|^--(field|raw-field)=.*=@/.test(x)))
