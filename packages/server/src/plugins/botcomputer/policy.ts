import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { ASSIGN, builtinSetRuns, dropKeywords, envRuns, EXPORTERS, execRuns, gFold, gitSub, hasScript, inlineCodeDeletes, isInterpreter, peel, progRisk, runnerInner, SHELL_NAMES, shellScript, WRAPPERS, writeVars, WRITER_NAMES } from '../../destructive.js'
import { real } from '../claude-code/realpath.js'
import { under } from '../claude-code/secretpaths.js'
import { botRoot, homeOf, ownerSecret } from './home.js'

/** How much a Bot may do on its own computer. The owner sets it; no tool the Bot has can change it. */
export type Autonomy = 'report' | 'workspace' | 'full'
export const AUTONOMY: Record<Autonomy, { label: string; says: string }> = {
  report: { label: 'Report only', says: 'Watches and summarizes. It can read and look around its computer but not change anything.' },
  workspace: { label: 'Act within its computer', says: 'Edits, runs, tests and commits on branches in its own clones. Nothing leaves its computer without your OK.' },
  full: { label: 'Full (still gated)', says: 'Also installs tools and uses the network on its own. Anything risky still waits for you.' },
}

/** run: go ahead. queue: park it as an approval card the owner answers whenever. deny: never, with the reason (and what to do instead). */
export type Verdict = { v: 'run' } | { v: 'queue'; kind: RiskKind; why: string } | { v: 'deny'; why: string }
export type RiskKind = 'push_protected' | 'send_message' | 'delete_outside' | 'spend' | 'credentials' | 'network' | 'untrusted_code' | 'other'

export const PROTECTED_DEFAULT = ['main', 'master', 'build', 'trunk', 'develop', 'production', 'prod', 'release', 'stable']
export const isProtectedBranch = (b: string, extra: string[] = []): boolean => {
  const n = b.replace(/^(?:refs\/)?(?:heads\/)?/, '').replace(/^\+/, '')
  return [...PROTECTED_DEFAULT, ...extra].includes(n) || /^(release|releases|hotfix|prod|production)[/-]/.test(n)
}

const READONLY = new Set(['ls', 'cat', 'head', 'tail', 'grep', 'rg', 'wc', 'sort', 'uniq', 'stat', 'du', 'df', 'echo', 'pwd', 'diff', 'jq', 'tree', 'file', 'basename', 'dirname', 'date', 'true', 'false', 'cut', 'tr', 'less', 'which', 'test', '[', 'printf', 'sed', 'awk', 'find'])
const READONLY_GIT = new Set(['log', 'show', 'diff', 'status', 'branch', 'rev-parse', 'ls-files', 'blame', 'ls-remote', 'remote', 'describe', 'shortlog', 'config', 'cat-file', 'rev-list', 'fetch', 'clone', 'tag', 'grep', 'stash'])
/** git subcommands in READONLY_GIT that only read in these forms: `branch`, `tag`, `remote` and `stash` also create, delete and change; `--output=f` writes; `-O`/`--open-files-in-pager` runs a program. */
const gitReadOnly = (sub: string, a: string[]): boolean => {
  if (a.some((x) => /^--output(=|$)|^--open-files-in-pager|^-O|^--ext-diff|^--textconv|^--upload-pack|^--receive-pack|^--exec/.test(x))) return false
  const ops = a.filter((x) => !x.startsWith('-'))
  if (sub === 'branch') return !a.some((x) => /^(-[a-zA-Z]*[dDmMcCuf]|--(delete|move|copy|set-upstream|unset-upstream|force|edit-description|track|no-track|create-reflog))/.test(x)) && (!ops.length || a.some((x) => /^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at)$/.test(x)))
  if (sub === 'tag') return !a.some((x) => /^(-[a-zA-Z]*[dasfumFe]|--(delete|annotate|sign|force|local-user|message|file|edit))/.test(x)) && (!ops.length || a.some((x) => /^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at)$/.test(x)))
  if (sub === 'remote') return !ops.length || ops[0] === 'show' || ops[0] === 'get-url'
  if (sub === 'stash') return ops[0] === 'list' || ops[0] === 'show'
  return true
}
/** Report mode: does this read-only program, with these args, write a file or run a program? Per-program, because sed, awk, sort, find, rg, tree and uniq each have a way to do both. */
const reportWrites = (head: string, a: string[]): boolean => {
  const flags = a.filter((x) => x.startsWith('-')), ops = a.filter((x) => !x.startsWith('-'))
  if (head === 'find') return a.some((x) => /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(x))
  if (head === 'sort' || head === 'tree') return flags.some((x) => /^-[a-zA-Z]*o|^--(output|compress-program)/.test(x))
  if (head === 'uniq') return ops.length >= 2
  if (head === 'rg') return flags.some((x) => /^--(pre|hostname-bin)(=|$)/.test(x))
  if (head === 'date') return flags.some((x) => /^(-s|--set)/.test(x))
  if ((head === 'awk' || head === 'sed') && inlineCodeDeletes(head, a)) return true // the shared reader: unknown options and unreadable programs fail closed
  if (head === 'awk') return flags.some((x) => /^(-f|--file|-i|--include|--load)/.test(x)) || a.some((x) => /\bsystem\b|\||\bgetline\b|\bprintf?\b[^;}]*>|\bclose\b/.test(x) && !x.startsWith('-'))
  if (head === 'sed') {
    if (flags.some((x) => /^-[a-zA-Z]*[if]|^--(in-place|file)/.test(x))) return true
    const scripts = a.flatMap((x, k) => (a[k - 1] === '-e' || a[k - 1] === '--expression' ? [x] : /^-e./.test(x) ? [x.slice(2)] : /^--expression=/.test(x) ? [x.slice(13)] : []))
    const first = a.find((x) => !x.startsWith('-') && !['-e', '--expression'].includes(a[a.indexOf(x) - 1] ?? ''))
    if (!scripts.length && first !== undefined) scripts.push(first)
    return scripts.some(sedWrites)
  }
  return false
}
/** A sed script that writes or runs: the `w`/`W`/`e` commands, or the `w`/`e` flag of `s`. Anything after the s///, y/// and address parts is a command letter. */
const sedWrites = (s: string): boolean => {
  const rest = s
    .replace(/s(.)(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1([a-zA-Z0-9]*)/gs, (_m, _d, fl: string) => (/[we]/i.test(fl) ? ' W ' : ' s '))
    .replace(/y(.)(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1/gs, ' y ')
    .replace(/\/(?:\\.|[^/])*\/[IM]*/g, ' ')
  return /[weWrR]/.test(rest.replace(/\b(?:[sy])\b/g, ''))
}
const NETWORK =/^(curl|wget|nc|ncat|netcat|socat|telnet|ssh|scp|sftp|ftp|rsync|nmap|dig|nslookup|ping|http|httpie|aria2c)$/
const MAIL = /^(sendmail|mail|mailx|msmtp|mutt|swaks|osascript|imsg|ssmtp|postfix|slackcat|telegram-send)$/
const MONEY = /^(stripe|aws|gcloud|az|doctl|flyctl|fly|heroku|vercel|netlify|terraform|pulumi|kubectl|eksctl|railway|wrangler|ibmcloud)$/
const DESTRUCTIVE = /^(rm|rmdir|mv|dd|truncate|shred|chmod|chown|chgrp|ln|unlink|cp|install|rsync|trash|srm|diskutil|wipefs|newfs_apfs|newfs_hfs|fdisk|gdisk|parted)$/
const NEVER = /^(sudo|su|doas|pkexec|crontab|at|batch|systemctl|launchctl|service|docker|podman|nsenter|chroot|mount|umount|kill|pkill|killall|setsid|nohup-root|passwd|useradd|visudo|iptables|ufw|tmux|screen|reboot|shutdown|halt|diskutil|wipefs|fdisk|gdisk|parted|newfs_apfs|newfs_hfs|tmutil)$/
const shq = (t: string): string => `'${t.replace(/'/g, `'\\''`)}'`

/** Split a command line on its separators so each simple command is judged alone. Quoting is respected well enough to keep `;` inside a quoted string whole. */
export function segments(cmd: string): string[][] {
  const out: string[][] = []
  let cur: string[] = [], tok = '', q = '', has = false
  const push = () => { if (has) cur.push(tok); tok = ''; has = false }
  const end = () => { push(); if (cur.length) out.push(cur); cur = [] }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!
    if (q) { if (c === q) q = ''; else if (c === '\\' && q === '"' && i + 1 < cmd.length && '"\\$`'.includes(cmd[i + 1]!)) tok += cmd[++i]; else tok += c; continue } // inside double quotes a backslash only escapes " \ $ and `: `"\!"` keeps it
    if (c === '"' || c === "'") { q = c; has = true; continue }
    if (c === '\\' && i + 1 < cmd.length) { tok += cmd[++i]; has = true; continue }
    if (c === '&' && ((has && /[<>]$/.test(tok)) || cmd[i + 1] === '>') && cmd[i + 1] !== '&') { tok += c; has = true; continue } // `2>&1`, `>&2`, `&>f` are redirect words, not a background `&`
    if (c === '|' && has && /[<>]$/.test(tok)) { tok += c; continue } // `>|f` is a redirect word (clobber), not a pipe
    if (c === ';' || c === '|' || c === '&' || c === '\n' || c === '(' || c === ')') { end(); continue }
    if (/\s/.test(c)) { push(); continue }
    tok += c; has = true
  }
  end()
  return out
}

/** A redirect word (`>f`, `2>&1`, `&>f`, `</dev/null`) or a bare operator (`>`, `2>>`) whose target is the next word. */
const REDIR = /^(?:\d*|&)[<>]/
const REDIR_OP = /^(?:\d*|&)[<>]+[&|]?$/
/** The files a redirect names in a segment, in every spelling (`>f`, `> f`, `2>f`, `&>f`, `>>f`, `>|f`, `>&f`, `n>&f`, `<>f`, `a>f`): the word after the operator, with a leading `&` or `|` dropped. */
const redirTargets = (ts: string[]): string[] => ts.flatMap((t, k) => [...t.split(/[<>]+[&|]?/).slice(1), ...(REDIR_OP.test(t) && k + 1 < ts.length ? [ts[k + 1]!] : [])]).filter(Boolean)
const word = (t: string): string => path.basename(t.replace(/^[A-Za-z_]\w*(?:\[[\s\S]*?\])?\+?=.*/, ''))
const PATHISH = /^(~|\/|\.\.?\/|\.\.$)/
/** Every path a word can carry: the word, what follows an `=` (`if=/p`, `of=/p`, `--dir=/p`), and what is attached to a short option (`-C/p`, `-o/p`, `-t/p`), twice over (`-o=/p`). */
export const pathValues = (a: string): string[] => {
  const out = new Set<string>([a])
  for (let n = 0; n < 2; n++) for (const x of [...out]) {
    const eq = x.indexOf('=')
    if (eq >= 0) out.add(x.slice(eq + 1))
    const m = /^-[A-Za-z]([^\s=-].*)$/s.exec(x)
    if (m) out.add(m[1]!)
  }
  return [...out]
}

export interface PolicyInput { ctx: Ctx; agentId: string; command: string; cwd: string; autonomy: Autonomy; tainted: boolean; extraProtected?: string[]; fed?: boolean; gitBranch?: (cwd: string) => string | undefined }

/** Command policy for a Bot's shell. A tripwire on top of the sandbox, not a replacement for it: where the process is not sandboxed (see `sandboxAvailable`), a script the Bot writes and runs can do what a command here could not. */
export function classify(i: PolicyInput): Verdict {
  const { ctx, command } = i
  const home = real(homeOf(ctx, i.agentId))
  const botsDir = real(path.join(ctx.cfg.dataRoot, 'bots'))
  if (/\$\(|`|<\(|>\(|\beval\b|\bsource\b|\|\s*(sh|bash|zsh|dash)\b|base64\s+(-d|--decode)/.test(command)) {
    return i.autonomy === 'report' ? { v: 'deny', why: 'Indirect commands ($(...), eval, piping into a shell) are not allowed while you only report.' } : { v: 'queue', kind: 'untrusted_code', why: 'Runs a command built at run time, which cannot be checked first' }
  }
  let worst: Verdict = { v: 'run' }
  const rank = (v: Verdict) => (v.v === 'deny' ? 2 : v.v === 'queue' ? 1 : 0)
  const set = (v: Verdict) => { if (rank(v) > rank(worst)) worst = v }
  if (i.autonomy === 'report' && />/.test(command.replace(/2>&1|>\s*\/dev\/null/g, ''))) set({ v: 'deny', why: 'Writing files is not allowed while you only report.' })
  // A path word outside home: `head` decides between asking (a destructive program) and denying
  const checkPaths = (items: string[], head: string): void => {
    for (const a of items) {
      if (/\{[^{}]*,[^{}]*\}/.test(a)) set(unreadable('A brace list (`{a,b}`) that expands to paths')) // `ls {<other bot>,x}`
      for (const p of pathValues(a)) {
      if (/(^|\/)\.\.(\/|$)/.test(p)) { set({ v: 'deny', why: 'Paths with ".." are not allowed; stay inside your home folder.' }); continue } // also `$HOME/../x`
      if (!PATHISH.test(p) || /^[a-z]+:\/\//i.test(p)) continue
      const abs = p.startsWith('~') ? (p === '~' || p.startsWith('~/') ? path.join(home, p.slice(1)) : p) : path.resolve(i.cwd, p)
      if (under(abs, home)) continue
      if (under(abs, botsDir) || ownerSecret(ctx, abs)) { set({ v: 'deny', why: `${abs} belongs to the owner or to another Bot. Your computer is ${home}.` }); continue }
      if (SYSTEM_READ.some((s) => under(abs, s))) { if (DESTRUCTIVE.test(head)) set({ v: 'queue', kind: 'delete_outside', why: `"${head}" on ${abs}, outside your computer` }); continue }
      if (DESTRUCTIVE.test(head)) set({ v: 'queue', kind: 'delete_outside', why: `"${head}" on ${abs}, outside your computer` })
      else set({ v: 'deny', why: `${abs} is outside your computer (${home}).` })
      }
    }
  }
  const unreadable = (what: string): Verdict => i.autonomy === 'report' ? { v: 'deny', why: `${what}; not allowed while you only report.` } : { v: 'queue', kind: 'untrusted_code', why: `${what}, which cannot be checked first` }
  const wv = writeVars(command) // A2-4: a write target that is not a literal path (`cat f > $1`, `touch $F`, `cd $X; touch y`) cannot be checked; a variable set to a literal on the same line is checked as that literal
  if (wv.dyn) set(unreadable('A write whose target is a variable, a glob or built at run time'))
  checkPaths(wv.lits, 'cp')
  for (const seg of segments(command)) {
    const toks = [...seg], lead: string[] = [] // lead: redirect words dropped from the front, still checked as paths below
    for (let n = -1; n !== toks.length;) { // leading redirects (`2>&1 sudo ls`, `>f sudo ls`, `> f sudo ls`) are not the program
      n = toks.length; dropKeywords(toks)
      while (toks.length && (ASSIGN.test(toks[0]!) || REDIR.test(toks[0]!))) { const r = REDIR.test(toks[0]!) && REDIR_OP.test(toks[0]!); lead.push(toks.shift()!); if (r && toks.length) lead.push(toks.shift()!) }
    } // `then sudo ls`, `! sudo ls`, `{ sudo ls`: the command after the keyword is what runs
    if (toks[0] && /^git-[a-z]/i.test(path.basename(toks[0]))) toks.splice(0, 1, 'git', path.basename(toks[0]).slice(4)) // `git-merge-index`, `git-upload-pack`: the dashed binary is `git <sub>` (A2-6e)
    const head = toks[0] ? gFold(word(toks[0]).toLowerCase()) : '' // grm is rm, gsudo is sudo
    if (lead.some(envRuns) || (EXPORTERS.test(head) && toks.slice(1).some(envRuns))) set(unreadable('An environment assignment (GIT_*, PAGER, EDITOR, LD_*, BASH_ENV, NODE_OPTIONS, ...) that makes a program run'))
    checkPaths(redirTargets(seg), head) // a redirect target is a path whatever program, or none (`>/etc/x`, `exec 3>/etc/x`), it belongs to
    if (!head) continue
    const args = toks.slice(1)
    if (/[$*?[{]/.test(toks[0]!) && !/^\[\[?$/.test(toks[0]!)) { // `sudo${IFS}ls`, `$0 ls`, `/usr/bin/s?do ls`: the program that runs is not the word written
      set(i.autonomy === 'report' ? { v: 'deny', why: 'Cannot tell which program a name with $, *, ? or [ runs; not allowed while you only report.' } : { v: 'queue', kind: 'untrusted_code', why: 'Runs a program whose name is built at run time, which cannot be checked first' })
      continue
    }
    if (NEVER.test(head)) { set({ v: 'deny', why: `"${head}" is not available on your computer. To run something on a schedule, use a watch; to stop a process, use computer_stop.` }); continue }
    if (Object.hasOwn(WRAPPERS, head)) { // judge the real command the wrapper runs (its own flags and values removed, the command's kept whole), as one more command
      const p = peel(toks, new Set([head])) // one wrapper at a time: what is left is judged again, so `env sudo ls` still meets the sudo rule
      if (p.unsure) { set(i.autonomy === 'report' ? { v: 'deny', why: `Cannot tell what "${head}" runs (${p.unsure}); not allowed while you only report.` } : { v: 'queue', kind: 'untrusted_code', why: `Cannot tell what "${head}" runs (${p.unsure})` }); continue }
      if (p.envs.some(envRuns)) set(unreadable('An environment assignment that makes a program run'))
      if (/^g?xargs$/.test(head) && p.rest.length && WRITER_NAMES.has(gFold(word(p.rest[0]!).toLowerCase()))) set(unreadable('xargs handing a writer program (touch, cp, mv, rm, ...) paths read at run time')) // A2-4
      if (p.rest.length && !p.noExec) set(classify({ ...i, fed: i.fed || /\|/.test(command), command: p.rest.map(shq).join(' ') })) // fed: the wrapped program may read its code from the pipe (`curl x | env python3`)
      continue
    }
    if (head === '.') set(unreadable('Runs a script file (`.` is `source`)')) // A2-6c
    if (builtinSetRuns(head, args)) set(unreadable('A builtin that sets a variable naming a program or its options (printf -v, read, mapfile, let, ${V:=x}, ...)'))
    const ri = runnerInner(head, args) // npx, uv run, bundle exec, direnv exec, ...: the program after the runner is judged as if it stood alone (A2-3)
    if (ri) {
      if (ri.unsure) set(unreadable(`Cannot tell what "${head}" runs (${ri.unsure})`))
      for (const c of ri.cmds) set(classify({ ...i, fed: i.fed || /\|/.test(command), command: c.map(shq).join(' ') }))
    }
    const risk = progRisk(head, args, !!i.fed || /\|/.test(command) || toks.some((t) => /^\d*<(?!\()/.test(t) || /^\d*<<</.test(t)))
    if (risk) set(unreadable(risk)) // A2-1, A2-2: an option that runs another program or a script
    const ex = execRuns(head, args) // find -exec / fd -x run a command of their own: judged as one more command
    if (ex) {
      if (ex.open) set(unreadable('find -exec without its terminator'))
      for (const c of ex.cmds) set(classify({ ...i, command: c.map(shq).join(' ') }))
    }
    if (inlineCodeDeletes(head, args)) { set(unreadable('An interpreter running inline code that deletes or runs programs')); continue }
    const plainArgs = args.filter((x, k) => !REDIR.test(x) && !REDIR_OP.test(args[k - 1] ?? '')) // not the redirects or their targets (a here-string's text is not a script name)
    if (isInterpreter(head) && !hasScript(plainArgs) &&!args.some((x) => /^-[a-zA-Z]*[ceEpr]|^--(?:eval|print|command|execute)/.test(x)) && (i.fed || /\|/.test(command) || toks.some((t) => /^\d*</.test(t)))) { set(unreadable('An interpreter reading its program from input')); continue } // `echo ... | python3`, `python3 <<< ...`, `python3 - <<EOF`
    if (SHELL_NAMES.includes(head)) {
      if (shellScript(args) !== undefined) { set({ v: 'queue', kind: 'untrusted_code', why: 'Runs a nested shell command' }); continue }
      const operand = (x: string, k: number) => !x.startsWith('-') && !REDIR.test(x) && !/^[-+][oO]$/.test(args[k - 1] ?? '') && !REDIR_OP.test(args[k - 1] ?? '') // a script file; not a flag, a redirect or their values
      const stdin = args.some((x) => /^-[a-zA-Z]*s[a-zA-Z]*$/.test(x)) || !args.some(operand)
      if (stdin) { // a shell with no script reads its program from stdin: a here-string is judged as the command it holds, a pipe or heredoc asks
        const k = args.findIndex((x) => /^\d*<<<./s.test(x) || /^\d*<<<$/.test(x))
        const text = k < 0 ? undefined : /^\d*<<<$/.test(args[k]!) ? args[k + 1] ?? '' : args[k]!.replace(/^\d*<<</, '')
        if (text !== undefined && !/[$`]/.test(text)) set(classify({ ...i, command: text }))
        else set(unreadable('A shell reading its commands from input'))
        continue
      }
    }
    // the program word, its arguments and the leading redirect words: the Bot's own folder is home, anything else is the owner's or another Bot's
    checkPaths([...lead, toks[0]!, ...args].flatMap((t) => (/[<>]/.test(t) ? [t, ...redirTargets([t])] : [t])), head)
    if (MAIL.test(head)) { set({ v: 'queue', kind: 'send_message', why: `"${head}" sends a message` }); continue }
    if (MONEY.test(head)) { set({ v: 'queue', kind: 'spend', why: `"${head}" can spend money or change cloud resources` }); continue }
    if (NETWORK.test(head)) {
      const posts = args.some((a) => /^(-d|--data\S*|-F|--form\S*|-T|--upload-file|--post\S*|-X|--request|--json)$/.test(a) || /^-X(POST|PUT|PATCH|DELETE)$/i.test(a))
      if (posts) set({ v: 'queue', kind: 'send_message', why: `"${head}" sends data to a server` })
      else if (i.autonomy === 'report') set({ v: 'deny', why: 'No network access while you only report. Use a watch to read a page.' })
      else if (i.autonomy === 'workspace' || i.tainted) set({ v: 'queue', kind: 'network', why: i.tainted ? `"${head}" after reading untrusted content could carry data out` : `"${head}" reaches the network` })
      continue
    }
    if (head === 'gh') {
      const sub = args.filter((a) => !a.startsWith('-'))
      const readonly = (sub[0] === 'pr' || sub[0] === 'issue' || sub[0] === 'run' || sub[0] === 'repo') && ['list', 'view', 'status', 'diff', 'checks', 'watch'].includes(sub[1] ?? '')
      if (!readonly) set({ v: 'queue', kind: 'credentials', why: `"gh ${sub.slice(0, 2).join(' ')}" acts with GitHub credentials` })
      continue
    }
    if (head === 'git') {
      const g = gitSub(args) // skips every global option and its value: `-c k=v`, `-C dir`, `--git-dir x`
      const sub = g.sub, subArgs = g.rest
      if (g.runs) { set(unreadable('A git setting (alias, pager, editor, hooks path, ...) that runs another program')); continue }
      if (sub === 'push') {
        const refs = subArgs.filter((a) => !a.startsWith('-'))
        const remote = refs[0], specs = refs.slice(1)
        const force = subArgs.some((a) => /^(-f|--force.*|--mirror|--all|--delete|-d|--prune|--tags)$/.test(a) || a.startsWith('+') || (a.startsWith('--') && a.replace(/=[\s\S]*$/, '').length >= 4 && ['--force', '--force-with-lease', '--force-if-includes', '--mirror', '--all', '--delete', '--prune', '--tags'].some((f) => f.startsWith(a.replace(/=[\s\S]*$/, ''))))) // abbreviations too (`--forc`)
        const targets = specs.map((s) => s.split(':').pop() ?? s)
        const cur = i.gitBranch?.(i.cwd)
        const hitsProtected = targets.length ? targets.some((t) => t === 'HEAD' ? (cur ? isProtectedBranch(cur, i.extraProtected) : true) : isProtectedBranch(t, i.extraProtected)) : cur ? isProtectedBranch(cur, i.extraProtected) : true
        if (force || hitsProtected) set({ v: 'queue', kind: 'push_protected', why: force ? 'A forced or bulk push' : `A push that updates ${targets.join(', ') || cur || 'the current branch'}, which is a protected branch` })
        else if (i.autonomy === 'report') set({ v: 'deny', why: 'Pushing is not allowed while you only report.' })
        else if (i.autonomy === 'workspace') set({ v: 'queue', kind: 'credentials', why: `Pushes ${targets.join(', ') || cur || 'the current branch'} to ${remote ?? 'its remote'}` })
        continue
      }
      if (i.autonomy === 'report' && (!READONLY_GIT.has(sub) || !gitReadOnly(sub, subArgs))) set({ v: 'deny', why: `"git ${sub}" changes things; while you only report you can read (log, show, diff, status, fetch, clone).` })
      if (i.autonomy === 'report' && sub === 'config' && !subArgs.includes('--get')) set({ v: 'deny', why: 'git config can only be read while you only report.' })
      if (/^(clone|fetch|pull|ls-remote|submodule)$/.test(sub) && i.tainted && subArgs.some((a) => /^(https?|ssh|git):\/\//.test(a) || /^[\w.-]+@[\w.-]+:/.test(a))) set({ v: 'queue', kind: 'network', why: 'A new remote after reading untrusted content could carry data out' })
      continue
    }
    if (i.autonomy === 'report') {
      if (!READONLY.has(head)) { set({ v: 'deny', why: `"${head}" is not allowed while you only report. You can read: ls, cat, grep, git log, and similar.` }); continue }
      if (reportWrites(head, plainArgs)) set({ v: 'deny', why: `"${head}" with these options writes files or runs programs; not allowed while you only report.` })
    }
  }
  return worst
}

/** Read-only system locations a command may name. Not the owner's home, not /etc (users, keys). */
export const SYSTEM_READ = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/opt', '/dev/null', '/dev/stdin', '/dev/stdout', '/dev/stderr', '/tmp']

export const scopeOf = (ctx: Ctx, agentId: string): { home: string; root: string } => ({ home: homeOf(ctx, agentId), root: botRoot(ctx, agentId) })
