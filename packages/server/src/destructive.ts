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

/** `NAME=v`, `NAME+=v` and the array-element form `NAME[subscript]=v` / `NAME[subscript]+=v`. */
export const ASSIGN = /^[A-Za-z_]\w*(?:\[[\s\S]*?\])?\+?=/ // the subscript may hold a quoted `]` (`A["]"]=x` reads as `A[]]=x` once the quotes are gone): it ends at the first `]` that is followed by the `=`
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

/** git's global options that take a value as the next word (`-c k=v`, `-C dir`, `--git-dir x`); the `--opt=value` spelling is one word. */
const GIT_VALUE_OPT = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env|--attr-source|--super-prefix)$/
/** A `-c` setting that makes git run a program or another command (an alias, a pager, an editor, a hooks path, a credential or ssh command). */
/**
 * An allowlist, not a denylist: git has too many keys that run a program (core.gitProxy, remote.*.uploadpack, submodule.*.update, trailer.*.cmd, difftool.*.cmd, web.browser, man.viewer, init.templateDir, core.worktree, http.sslCertCommand, ...).
 * Only these keys are known harmless; every other `-c` key counts as running a program.
 */
const GIT_CFG_OK = /^(?:user\.(?:name|email)|color\.[\w.-]+|core\.(?:abbrev|quotepath|precomposeunicode|autocrlf|filemode|ignorecase|safecrlf|whitespace|eol|untrackedcache)|advice\.[\w.-]+|init\.defaultbranch|http\.version|pull\.(?:rebase|ff)|push\.(?:default|followtags|autosetupremote)|status\.[\w.-]+|log\.(?:date|abbrevcommit|decorate|follow)|diff\.(?:algorithm|context|renames|colormoved|noprefix|mnemonicprefix|wserrorhighlight)|merge\.(?:ff|conflictstyle)|fetch\.(?:prune|prunetags)|column\.[\w.-]+|i18n\.(?:commitencoding|logoutputencoding)|gc\.auto)$/i // safe.directory is not here (A2: `-c safe.directory=*` lets git run the config and hooks of a repository owned by someone else); help.autocorrect is not here: with it git runs a near-miss subcommand (`pusj`) that the floors do not know as push
const GIT_CFG_FALSE_ONLY = /^(?:commit|tag)\.gpgsign$/i
/** One `-c`/`--config-env` setting (`key=value`, `key`): harmless only when the key is on the allowlist (a gpgsign key only when set to false). */
const gitCfgOk = (c: string): boolean => {
  const eq = c.indexOf('=')
  const key = (eq < 0 ? c : c.slice(0, eq)).trim()
  if (GIT_CFG_FALSE_ONLY.test(key)) return eq >= 0 && /^(?:false|0|no|off)$/i.test(c.slice(eq + 1).trim())
  return GIT_CFG_OK.test(key)
}
/**
 * The one git subcommand reader: skips every global option (and the value of those that take one) and returns the subcommand, its args, and the `-c`/`--config-env` settings.
 * `runs`: a setting makes git run a program, so the subcommand shown is not all that runs (callers fail closed).
 */
export const gitSub = (args: string[]): { sub: string; rest: string[]; cfg: string[]; runs: boolean } => {
  const cfg: string[] = []
  let i = 0, execPath = false
  for (; i < args.length && isFlag(args[i]); i++) {
    const x = args[i]
    if (GIT_VALUE_OPT.test(x)) { if (x === '-c' || x === '--config-env') cfg.push(args[i + 1] ?? ''); i++ } else if (x.startsWith('--config-env=')) cfg.push(x.slice(13))
    else if (x.startsWith('--exec-path=')) execPath = true // a bare `--exec-path` only prints the path; `=dir` makes git run its subcommands from dir
    else if (x === '--') break
  }
  const sub = args[i] ?? '', rest = args.slice(i + 1)
  return { sub, rest, cfg, runs: execPath || !cfg.every(gitCfgOk) || gitRunsCommand(sub, rest) }
}
/**
 * A git subcommand that runs a command given on its line: `rebase --exec/-x`, `bisect run`, `submodule foreach`, `difftool -x/--extcmd`, `filter-branch`, `filter-repo`, `grep -O`, and `--upload-pack/--receive-pack/--exec` on any subcommand (`fetch`, `clone`, `ls-remote`, `archive`); `clone -u`.
 * Fails closed: the command line is not read, so callers treat the call as unreadable (a floor hit; the Bot policy queues it).
 */
/**
 * `git config` writes the same keys `-c` sets, but persistently (`--global` writes the owner's ~/.gitconfig), so a write of a key off the allowlist runs a program later.
 * Read forms (`--get*`, `-l/--list`, `get`, `list`, a lone key) are fine; an edit opens an editor; an unreadable form fails closed.
 */
const gitConfigRuns = (r: string[]): boolean => {
  const VAL = /^(?:-f|--file|--blob|-t|--type|--default|--comment)$/
  const ops: string[] = []
  let read = false, edit = false, flagWrite = false
  for (let i = 0; i < r.length; i++) {
    const x = r[i]
    if (VAL.test(x)) { i++; continue }
    if (x === '--') continue
    if (/^--(?:get|list|name-only|show-origin|show-scope|includes|no-includes|global|system|local|worktree|null|bool|int|path|expiry-date|bool-or-int|file=|blob=|type=|default=|comment=)/.test(x) || /^-[lzt]$/.test(x) || /^-[A-Za-z]$/.test(x) && x !== '-e') { if (/^--get|^--list|^-l$/.test(x)) read = true; continue }
    if (/^--(?:edit|add|replace-all|unset|unset-all|rename-section|remove-section)/.test(x) || x === '-e') { if (/^--edit$|^-e$/.test(x)) edit = true; else flagWrite = true; continue }
    if (isFlag(x)) return true // an option this reader does not know
    ops.push(x)
  }
  if (edit) return true
  if (ops[0] === 'edit') return true
  if (ops[0] === 'get' || ops[0] === 'list') return false
  const sub = ['set', 'unset'].includes(ops[0]) ? ops.shift() : undefined
  if (read) return false
  if (!sub && !flagWrite && ops.length < 2) return false // `git config key` reads
  const key = ops[0]
  if (key === undefined) return false
  return !gitCfgOk(ops.length > 1 && sub !== 'unset' ? `${key}=${ops[1]}` : key)
}
/** Is `x` the long option `full`, or an abbreviation of it (git accepts any unique prefix; fail closed from 3 characters)? `--opt=value` counts. */
const gitLongOpt = (x: string, full: string): boolean => {
  if (!x.startsWith('--')) return false
  const n = x.replace(/=[\s\S]*$/, '')
  return n.length >= 3 && full.startsWith(n)
}
/** Subcommands that run a program of their own, serve, schedule or drive a foreign tool whatever their options say. */
const GIT_ALWAYS_RUNS = new Set(['filter-branch', 'filter-repo', 'daemon', 'instaweb', 'http-backend', 'receive-pack', 'shell', 'web--browse', 'remote-ext', 'remote-fd', 'for-each-repo', 'svn', 'p4', 'cvsimport', 'cvsexportcommit', 'cvsserver', 'archimport', 'scalar', 'merge-index', 'upload-pack', 'upload-archive'])
/** Subcommands that take a remote URL: a `name::address` URL runs the program git-remote-name (`ext::sh -c ..`, `fd::`). */
const GIT_REMOTE_SUBS = new Set(['clone', 'fetch', 'pull', 'push', 'ls-remote', 'remote', 'archive', 'submodule', 'fetch-pack', 'send-pack'])
/** `clone` and `init` options that run something or set config inside the new repository: `-c`/`--config` (read like the global `-c`), `--template` (its hooks run during the clone), `clone -u`. */
const cloneInitRuns = (sub: string, r: string[]): boolean => {
  for (let i = 0; i < r.length; i++) {
    const x = r[i]
    if (x === '--') break
    if (x.startsWith('--')) {
      if (gitLongOpt(x,'--template')) return true
      if (gitLongOpt(x,'--config')) {
        const eq = x.indexOf('=')
        if (!gitCfgOk(eq >= 0 ? x.slice(eq + 1) : r[i + 1] ?? '')) return true
        if (eq < 0) i++
      }
    } else if (isFlag(x) && x.length > 1) {
      for (let k = 1; k < x.length; k++) {
        const ch = x[k]
        if (ch === 'u' && sub === 'clone') return true
        if (ch === 'c') {
          const rest = x.slice(k + 1)
          if (!gitCfgOk(rest || (r[i + 1] ?? ''))) return true
          if (!rest) i++
          break
        }
        if ('bojt'.includes(ch)) { if (k + 1 >= x.length) i++; break } // takes a value: the rest of the word, or the next word
      }
    }
  }
  return false
}
const gitRunsCommand = (sub: string, r: string[]): boolean => {
  if (GIT_ALWAYS_RUNS.has(sub)) return true
  if (sub === 'config') return gitConfigRuns(r)
  if (r.some((x) => gitLongOpt(x,'--upload-pack') || gitLongOpt(x,'--receive-pack') || gitLongOpt(x,'--exec') || gitLongOpt(x,'--exec-path'))) return true
  if (GIT_REMOTE_SUBS.has(sub) && r.some((x) => /(?:^|=)[A-Za-z][\w.+-]*::/.test(x))) return true
  const ops = r.filter((x) => !isFlag(x))
  if (sub === 'clone' || sub === 'init') return cloneInitRuns(sub, r)
  if (sub === 'rebase') return r.some((x) => /^-[a-zA-Z]*x/.test(x))
  if (sub === 'bisect') return ops.includes('run')
  if (sub === 'submodule') return ops.includes('foreach')
  if (sub === 'difftool') return r.some((x) => gitLongOpt(x,'--extcmd') || /^-[a-zA-Z]*x/.test(x))
  if (sub === 'grep') return r.some((x) => /^-[a-zA-Z]*O/.test(x) || gitLongOpt(x,'--open-files-in-pager'))
  if (sub === 'maintenance') return ops.some((o) => /^(?:start|stop|register|unregister)$/.test(o))
  if (sub === 'send-email') return r.some((x, i) => ['--to-cmd', '--cc-cmd', '--header-cmd', '--sendmail-cmd'].some((f) => x.replace(/=[\s\S]*$/, '').length > 4 && gitLongOpt(x,f)) || (gitLongOpt(x,'--smtp-server') && x.replace(/=[\s\S]*$/, '') === '--smtp-server' && (x.includes('=') ? x.slice(x.indexOf('=') + 1) : r[i + 1] ?? '').startsWith('/')))
  return false
}

/**
 * An environment assignment that makes a program run or changes which one runs (`GIT_SSH_COMMAND=..`, `PAGER=..`, `GIT_CONFIG_COUNT=..`, `LD_PRELOAD=..`, `BASH_ENV=..`, `NODE_OPTIONS=..`). Everything else is harmless.
 * The few spellings that cannot run anything (`GIT_AUTHOR_NAME`, `GIT_TERMINAL_PROMPT`, `GIT_EDITOR=true`, `PAGER=cat`, `NODE_OPTIONS=--max-old-space-size=N`) are allowed.
 */
const ENV_SAFE = /^(?:CI|NODE_ENV|TZ|LANG|LANGUAGE|LC_\w+|FORCE_COLOR|NO_COLOR|CLICOLOR|CLICOLOR_FORCE|DEBUG|TERM|COLUMNS|LINES|PORT|HOST|HOSTNAME|DEBIAN_FRONTEND|VERBOSE|LOG_LEVEL|(?!GIT_|LD_|DYLD_|npm_config_|NPM_CONFIG_|DOCKER_|CONTAINER_|KUBE|GH_|GITHUB_|GITLAB_|SSH_|\w*PROXY)\w+_(?:URL|PORT|HOST|TOKEN|KEY|SECRET|ID|NAME|MODE|LEVEL|USER|EMAIL|REGION|PROFILE))$/
const ENV_HARMLESS = /^(?:GIT_(?:TERMINAL_PROMPT|AUTHOR_(?:NAME|EMAIL|DATE)|COMMITTER_(?:NAME|EMAIL|DATE)|OPTIONAL_LOCKS|TRACE\w*|CONFIG_NOSYSTEM|MERGE_AUTOEDIT|NO_REPLACE_OBJECTS|LITERAL_PATHSPECS|ADVICE|FLUSH)|PYTHON(?:UNBUFFERED|DONTWRITEBYTECODE|UTF8|IOENCODING))$/
const ENV_PROGRAM_HARMLESS = /^(?:GIT_PAGER|GIT_EDITOR|GIT_SEQUENCE_EDITOR|PAGER|MANPAGER|EDITOR|VISUAL)$/
export const envRuns = (asg: string): boolean => {
  const m = /^([A-Za-z_]\w*)(\[[\s\S]*?\])?(\+?)=([\s\S]*)$/.exec(asg)
  if (!m) return false
  if (/\$\(|`/.test(m[4])) return true // a value built by a command is not readable (A2-5d)
  if (m[2] && /[$`]/.test(m[2])) return true // `a[$(cmd)]=1` runs cmd while the subscript is evaluated
  const append = !!m[3] || !!m[2] // `GIT_PAGER+=x` appends to what is there, `GIT_PAGER[0]=x` sets an element of it: never harmless
  const name = m[1], val = m[4]
  if (!append && ENV_PROGRAM_HARMLESS.test(name)) return !/^(?:cat|less|more|true|false|:|)$/.test(val)
  if (!append && name === 'NODE_OPTIONS') return !/^--max[-_]old[-_]space[-_]size=\d+$/.test(val)
  if (!append && ENV_HARMLESS.test(name)) return false
  return !ENV_SAFE.test(name) // an allowlist: any name not known harmless may name a program or its options (RSYNC_RSH, TAR_OPTIONS, MAKEFLAGS, CC, RUSTC_WRAPPER, LUA_INIT, ...)
}
export const EXPORTERS = /^(?:export|declare|typeset|readonly|local)$/

/** A word that is not a literal path: a variable, a command substitution (which parse leaves as an empty word), a glob or a brace list. */
const dynWord = (w: string): boolean => /[$*?[{`]|^$/.test(w)
/** A path that leaves the working folder as far as the floors can tell: absolute, `~`, a `..` path or not literal. */
const outsidePath = (p: string): boolean => /^(?:\/|~)/.test(p) || /(?:^|\/)\.\.(?:\/|$)/.test(p) || dynWord(p)
/** The value of a long option in either spelling (`--output=f`, `--output f`), abbreviations included; undefined when it is not there. */
const longVal = (r: string[], full: string): string[] => r.flatMap((x, i) => (gitLongOpt(x, full) ? [x.includes('=') ? x.slice(x.indexOf('=') + 1) : r[i + 1] ?? ''] : []))
/** git subcommands that write a file the command line names (`diff --output=f`, `archive -o f`, `format-patch -o d`, `bundle create f`, `fast-export --export-marks=f`, `checkout-index --prefix=d`, `credential-store --file f`): a hit when the target leaves the working folder. */
export const gitWriteTargets = (sub: string, r: string[]): string[] => {
  const targets: string[] = []
  if (sub === 'diff' || sub === 'log' || sub === 'show' || sub === 'archive' || sub === 'format-patch' || sub === 'range-diff') targets.push(...longVal(r, '--output'))
  if (sub === 'archive' || sub === 'format-patch') r.forEach((x, i) => { if (x === '-o') targets.push(r[i + 1] ?? ''); else if (/^-o./.test(x)) targets.push(x.slice(2)) })
  if (sub === 'format-patch') targets.push(...longVal(r, '--output-directory'))
  if (sub === 'bundle' && r[0] === 'create') targets.push(r.slice(1).find((x) => !isFlag(x)) ?? '')
  if (sub === 'fast-export') targets.push(...longVal(r, '--export-marks'))
  if (sub === 'checkout-index') targets.push(...longVal(r, '--prefix'))
  if (sub === 'credential-store' || sub === 'credential-cache') targets.push(...longVal(r, '--file'))
  return targets
}
const gitWritesOutside = (sub: string, r: string[]): boolean => gitWriteTargets(sub, r).some(outsidePath)

const git = (all: string[]): boolean => {
  const { sub, rest: r, runs } = gitSub(all)
  if (runs) return true
  if (gitWritesOutside(sub, r)) return true
  if (sub === 'rm') return r.some((x) => x === '--force' || short(x, 'rf') || x === '--recursive')
  if (sub === 'filter-repo') return true
  if (sub === 'push') return r.some((x) => ['--force', '--force-with-lease', '--force-if-includes', '--delete', '--mirror', '--prune'].some((f) => gitLongOpt(x, f)) || short(x, 'fd') || /^\+|^:./.test(x))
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
  if (s === 'image') return (t === 'prune' && fl('a', '--all')) || t === 'rm'
  return (s === 'rm' && fl('f', '--force')) || s === 'rmi'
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
  xargs: { val: /^(-[nIJPLdsEa]|--(max-args|max-procs|max-lines|delimiter|max-chars|eof|arg-file))$/, plain: false }, // --replace and -i take their word only as `=x` / attached
}
const G_NAMES = ['timeout', 'nice', 'env', 'stdbuf', 'nohup', 'xargs', 'time', 'command', 'sudo']
for (const k of G_NAMES) WRAPPERS[`g${k}`] = WRAPPERS[k]! // Homebrew coreutils and findutils spell these with a g
/** GNU programs Homebrew installs with a g in front (`grm`, `gfind`, `gdd`): the same program, so every check reads the name without it. */
const G_PROGS = new Set(['rm', 'mv', 'cp', 'dd', 'shred', 'truncate', 'ln', 'chmod', 'chown', 'chgrp', 'find', 'sed', 'awk', 'tee', 'install', 'unlink', 'rmdir', 'kill', 'tar', 'xargs', 'sort', 'uniq', 'du', 'ls', 'cat', 'head', 'tail', 'tree', 'date', 'diff', 'grep', 'stat', 'printf', 'echo', 'readlink', 'mkdir', 'touch', 'split', 'sync', 'sudo'])
export const gFold = (name: string): string => (name.length > 2 && name[0] === 'g' && G_PROGS.has(name.slice(1)) ? name.slice(1) : name)
/** Programs that run a command line whose grammar peel does not read (su -c, chroot dir cmd, parallel :::...): the inner command is never known, so they are opaque and peel reports them unsure. */
export const OPAQUE_RUNNERS = ['su', 'pkexec', 'runuser', 'script', 'strace', 'parallel', 'unshare', 'nsenter', 'chroot', 'systemd-run', 'sandbox-exec', 'ssh', 'entr', 'fakeroot', 'faketime', 'numactl', 'cpulimit', 'proxychains4', 'proxychains', 'dtruss', 'ltrace', 'lockf', 'gdb', 'lldb', 'sg']
for (const k of OPAQUE_RUNNERS) WRAPPERS[k] = { plain: false }
/** Shell keywords that can stand in front of a command (`then rm -rf ~`, `! rm x`, `do ...`, `{ ...`): the command after them is what runs. `time` is a wrapper, not listed. */
const SHELL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', '!', 'coproc', '{', '}'])
export const dropKeywords = (a: string[]): void => { while (a.length && SHELL_KEYWORDS.has(a[0]!)) a.shift() }
/** The script word of a shell `-c` (flags like `-lc`, then an optional `--`); undefined when there is none. */
export const shellScript = (args: string[]): string | undefined => {
  const i = args.findIndex((x) => /^-(?:[a-zA-Z]*c[a-zA-Z]*|Command)$/.test(x))
  if (i < 0) return undefined
  const j = args[i + 1] === '--' ? i + 2 : i + 1
  return j < args.length ? args[j] : undefined
}
export const PLAIN_WRAPPERS: ReadonlySet<string> = new Set(Object.keys(WRAPPERS).filter((k) => WRAPPERS[k].plain))
export const SHELL_NAMES = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'ash', 'rbash', 'pwsh', 'powershell', 'nu', 'elvish', 'xonsh', 'mksh', 'yash']
/** Long wrapper flags that take no value; any other long flag without `=` might, so it is unreadable. */
const LONG_BOOL = /^--(?:replace|login|shell|stdin|background|foreground|non-interactive|preserve-env|preserve-groups|set-home|askpass|validate|reset-timestamp|remove-timestamp|ignore-environment|null|debug|verbose|preserve-status|quiet|version|help|no-[\w-]+|ignore-[\w-]+|ctty|fork|wait|show|find)$/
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
  const repl: string[] = [] // xargs replace strings (-I{}, -J@, -i, --replace): where one stands as the program, the program is whatever the pipe feeds in
  const out = (extra: Partial<Peeled> = {}): Peeled => ({ rest: a, wraps, envs, ...(envUnsafe ? { envUnsafe: true as const } : {}), ...extra })
  for (let depth = 0; ; depth++) {
    if (depth > 12) return out({ unsure: 'wrappers nested too deep' }) // a fixed point not reached: fail closed
    while (a.length && (ASSIGN.test(a[0]) || SHELL_KEYWORDS.has(a[0]))) { if (SHELL_KEYWORDS.has(a[0])) a.shift(); else envs.push(a.shift()!) }
    const w0 = a.length ? base(a[0]).toLowerCase() : ''
    const w = G_NAMES.some((k) => w0 === `g${k}`) ? w0.slice(1) : w0 // gtimeout is timeout
    const spec = Object.hasOwn(WRAPPERS, w0) && (!names || names.has(w0)) ? WRAPPERS[w0] : undefined
    if (!spec) {
      const prog = a.length ? base(a[0]).toLowerCase() : ''
      if (repl.length && a.length && (repl.some((p) => a[0].includes(p)) || SHELL_NAMES.includes(prog) || prog === 'eval' || INLINE.test(prog) || /^g?(?:env|sudo|doas|exec|command|nohup|nice|time)$/.test(prog))) return out({ unsure: 'xargs replace string as the program' })
      break
    }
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
      if (w === 'xargs') {
        if (x.startsWith('--replace')) repl.push(value || '{}')
        else if (/^-i/.test(x)) repl.push(x.slice(2) || '{}')
        else if (/^-[a-zA-Z0-9]*[IJ]/.test(x) && value !== undefined) repl.push(value || '{}')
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
export const unwrap = (argv: Argv | string[]): { name: string; args: string[]; unsure?: string; here?: string; from?: Argv; dyn?: boolean; stdinFrom?: true; heredoc?: true } | undefined => {
  const a: string[] = []
  let heredoc = false // `<<TAG`: the program reads the lines after this one
  let stdinFrom = false // `< file`, `0<file`, `<(...)`: the shell's program is read from somewhere that is not in the command line
  let here: string | undefined // the text of a `<<<` here-string: a shell reading stdin runs it
  // ponytail: redirections are dropped by shape, so a quoted '>' operand is dropped too
  for (let k = 0; k < argv.length; k++) {
    const h = /^\d*<<<(.*)$/s.exec(argv[k])
    if (h) here = h[1] || (k + 1 < argv.length ? argv[++k] : '')
    else if (!REDIR.test(argv[k])) a.push(argv[k])
    else if (/^\d*<<-?/.test(argv[k])) { heredoc = true; if (/^\d*<<-?$/.test(argv[k])) k++ }
    else if (/^\d*<(?!<)/.test(argv[k]) || (k === argv.length - 1 && /^\d*<$/.test(argv[k]))) { stdinFrom = true; if (/^\d*<$/.test(argv[k])) k++ }
    else if (/^(?:\d*|&)[<>]+[&|]?$/.test(argv[k])) k++
  }
  const p = peel(a)
  if (p.unsure) return { name: '', args: [], unsure: p.unsure }
  if (p.envs.some(envRuns)) return { name: '', args: [], unsure: 'environment assignment that runs a program' } // `GIT_SSH_COMMAND=.. git fetch`, `env PAGER=.. git log`, `PAGER=..;`
  if ((argv as Argv).dyn && p.envs.some((e) => envRuns(e.replace(/=[\s\S]*$/, '=\u0000')))) return { name: '', args: [], unsure: 'environment assignment built by a command' } // `GIT_PAGER=$(echo x) git log`: parse drops the substitution, the value looks empty (A2-5d)
  if (p.noExec || !p.rest.length) return undefined
  let name = gFold(base(p.rest[0]).toLowerCase())
  if (EXPORTERS.test(name) && p.rest.slice(1).some(envRuns)) return { name: '', args: [], unsure: 'exported environment that runs a program' }
  if (!name || /[$*?\s;&|<>(){}`]/.test(p.rest[0])) return { name: '', args: [], unsure: 'program word' } // `$X -rf ~`, `$(echo rm) x`, `/bin/r?`: what runs is not known
  const args = p.rest.slice(1)
  if (/^git-[a-z][\w-]*$/.test(name)) { args.unshift(name.slice(4)); name = 'git' } // `git-merge-index`, `git-upload-pack`: the dashed binary is `git <sub>` (A2-6e)
  if (p.wraps.some((x) => /^g?xargs$/.test(base(x).toLowerCase()))) args.push('*') // appended paths are unknown and many: treated as a glob
  return { name, args, ...(here !== undefined ? { here } : {}), ...((argv as Argv).from ? { from: (argv as Argv).from } : {}), ...((argv as Argv).dyn ? { dyn: true } : {}), ...(stdinFrom ? { stdinFrom: true as const } : {}), ...(heredoc ? { heredoc: true as const } : {}) }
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
  return DATA_READER.test(base(w[0] ?? '')) // ponytail: `python3 - <<EOF` runs its body, but dropping it here only hides words from the force/owner-data scans; the command line itself (`unwrap().heredoc`, interpFed) is the floor hit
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
  const { sub, rest: r, runs } = gitSub(args)
  if (runs) return true // `-c alias.p=push`, `-c core.sshCommand=...`: the command that runs is not the one written
  if (sub === 'reset') return r.includes('--hard')
  if (sub !== 'push') return false
  return r.some((x) => {
    if (/^-[a-zA-Z]*[fd]/.test(x) && !x.startsWith('--')) return true // -d is --delete
    if (/^[+:][^\s+:]/.test(x)) return true // +ref forces, :ref deletes the remote ref
    if (!x.startsWith('--')) return false
    const o = x.split('=')[0]
    return o.startsWith('--force') || (o.length >= 4 && ['--force', '--force-with-lease', '--force-if-includes', '--delete', '--mirror', '--prune'].some((f) => f.startsWith(o)))
  })
}

/** An interpreter given its program inline (`python -c`, `node -e`, `perl -e`, `ruby -e`, `osascript -e`): the code is not parsed, so any word that deletes or erases is a hit (fail closed). */
const INLINE = /^(?:python|pypy|ruby|perl|php|lua|luajit|resty|node|nodejs|deno|bun|tsx|ts-node|osascript|swift|tclsh|rscript|julia|expect)[\d.]*$/i
/** awk and sed take their program as an operand (not behind -c): the text is checked for `system`, pipes, `getline`, the sed `e` command and the `e` flag of `s///`. */
const AWK = /^(?:g|m|n)?awk[\d.]*$/i, SED = /^g?sed$/i
const AWK_BAD = /system|\||getline|@|`|\\x[0-9a-f]{2}|\\[0-7]{3}|ENVIRON/i
/** An awk output redirect (`print > "f"`, `printf >> f`, `print > $1`) writes a file the command line does not show: a `>` in a program that prints is a hit (a comparison in a program without print/printf is not). */
const awkWrites = (t: string): boolean => /print/.test(t) && t.includes('>')
/** Program text of a sed or awk call. `bad`: an option the reader does not know (or one that loads code), so the program operand cannot be told from an option value: callers fail closed. */
interface Prog { texts: string[]; bad: boolean; file: boolean }
/** Resolve a long option by unique-prefix against a table of canonical names; undefined when it matches none, or matches names of different kinds. */
const longOpt = (name: string, table: Record<string, 'val' | 'bool' | 'expr' | 'file' | 'bad'>): 'val' | 'bool' | 'expr' | 'file' | 'bad' | undefined => {
  const ks = Object.keys(table).filter((k) => k.startsWith(name.slice(2)))
  if (!name.slice(2) || !ks.length) return undefined
  const kinds = new Set(ks.map((k) => table[k]))
  return kinds.size === 1 ? table[ks[0]!] : undefined
}
const SED_LONG: Record<string, 'val' | 'bool' | 'expr' | 'file'> = { expression: 'expr', file: 'file', 'line-length': 'val', 'in-place': 'bool', 'regexp-extended': 'bool', quiet: 'bool', silent: 'bool', 'null-data': 'bool', separate: 'bool', unbuffered: 'bool', posix: 'bool', debug: 'bool', sandbox: 'bool', 'follow-symlinks': 'bool', binary: 'bool', help: 'bool', version: 'bool', 'zero-terminated': 'bool' }
const sedProg = (args: string[]): Prog => {
  const texts: string[] = []
  let first: string | undefined, file = false, bad = false
  for (let i = 0; i < args.length; i++) {
    const x = args[i]!
    if (x === '--') { if (first === undefined) first = args[i + 1]; break }
    if (x.startsWith('--')) {
      const eq = x.indexOf('='), kind = longOpt(eq < 0 ? x : x.slice(0, eq), SED_LONG)
      if (!kind) { bad = true; continue }
      const val = eq < 0 ? undefined : x.slice(eq + 1)
      if (kind === 'expr') texts.push(val ?? args[++i] ?? '')
      else if (kind === 'file') { file = true; if (val === undefined) i++ }
      else if (kind === 'val' && val === undefined) i++
    } else if (x.length > 1 && x[0] === '-') {
      for (let k = 1; k < x.length; k++) {
        const c = x[k]!
        if (/[nsuzErb]/.test(c)) continue
        if (c === 'i') break // the rest is the backup suffix
        if (c === 'e' || c === 'f' || c === 'l') {
          const v = k + 1 < x.length ? x.slice(k + 1) : (args[++i] ?? '')
          if (c === 'e') texts.push(v); else if (c === 'f') file = true
          break
        }
        bad = true; break
      }
    } else if (first === undefined) first = x
  }
  if (first !== undefined && !texts.length && !file) texts.push(first)
  return { texts, bad, file }
}
const AWK_LONG: Record<string, 'val' | 'bool' | 'expr' | 'file' | 'bad'> = { 'field-separator': 'val', assign: 'val', file: 'file', source: 'expr', include: 'bad', load: 'bad', exec: 'bad', posix: 'bool', traditional: 'bool', 're-interval': 'bool', sandbox: 'bool', lint: 'bool', 'lint-old': 'bool', 'non-decimal-data': 'bool', 'characters-as-bytes': 'bool', copyright: 'bool', 'gen-pot': 'bool', help: 'bool', optimize: 'bool', 'no-optimize': 'bool', csv: 'bool', 'use-lc-numeric': 'bool', bignum: 'bool', version: 'bool', debug: 'bool', 'dump-variables': 'bool', profile: 'bool', 'pretty-print': 'bool', 'trace': 'bool' }
const awkProg = (args: string[]): Prog => {
  const texts: string[] = []
  let first: string | undefined, file = false, bad = false
  for (let i = 0; i < args.length; i++) {
    const x = args[i]!
    if (x === '--') { if (first === undefined) first = args[i + 1]; break }
    if (x.startsWith('--')) {
      const eq = x.indexOf('='), kind = longOpt(eq < 0 ? x : x.slice(0, eq), AWK_LONG)
      if (!kind || kind === 'bad') { bad = true; continue }
      const val = eq < 0 ? undefined : x.slice(eq + 1)
      if (kind === 'expr') texts.push(val ?? args[++i] ?? '')
      else if (kind === 'file') { file = true; if (val === undefined) i++ }
      else if (kind === 'val' && val === undefined) i++
    } else if (x.length > 1 && x[0] === '-') {
      for (let k = 1; k < x.length; k++) {
        const c = x[k]!
        if (/[bcCghMnNOPrsStVz]/.test(c)) continue
        if (/[dDLp]/.test(c)) break // optional attached value
        if (c === 'm') { const v = x.slice(k + 2); if (!v) i++; break } // -mr N, -mf N
        if (c === 'F' || c === 'v' || c === 'o' || c === 'e' || c === 'f') {
          const v = k + 1 < x.length ? x.slice(k + 1) : (args[++i] ?? '')
          if (c === 'e') texts.push(v); else if (c === 'f') file = true
          break
        }
        bad = true; break // -i, -l, -E (load code), -W, an unknown flag
      }
    } else if (first === undefined) first = x
  }
  if (first !== undefined && !texts.length && !file) texts.push(first)
  return { texts, bad, file }
}
/**
 * Reads a sed script the way sed does (addresses, `s` and `y` parts, command letters) and reports 1 when it holds an `e`, `w` or `W` command or an `s` flag e/w, 2 when it cannot be parsed, else 0.
 * `br`: a `[...]` bracket expression may hold the delimiter (BSD and POSIX); GNU sed ends the part at the first delimiter. The caller runs both readings.
 */
const sedScan = (s: string, br: boolean): 0 | 1 | 2 => {
  let i = 0
  const n = s.length
  const part = (d: string, regex: boolean): boolean => {
    for (; i < n; i++) {
      const c = s[i]!
      if (c === '\\') { i++; continue }
      if (regex && br && c === '[') {
        let j = i + 1
        if (s[j] === '^') j++
        if (s[j] === ']') j++
        while (j < n && s[j] !== ']') {
          if (s[j] === '[' && /[:.=]/.test(s[j + 1] ?? '')) { const e = s.indexOf(`${s[j + 1]}]`, j + 2); if (e < 0) return false; j = e + 2 } else j++
        }
        if (j >= n) return false
        i = j; continue
      }
      if (c === d) { i++; return true }
    }
    return false
  }
  const digits = () => { while (i < n && /\d/.test(s[i]!)) i++ }
  const addr = (): boolean | 'fail' => {
    const c = s[i]
    if (c !== undefined && /\d/.test(c)) { digits(); if (s[i] === '~') { i++; digits() } return true }
    if (c === '$') { i++; return true }
    if (c === '/' || c === '\\') {
      let d = '/'
      if (c === '\\') { i++; d = s[i] ?? ''; if (!d || d === '\n' || d === '\\') return 'fail' }
      i++
      if (!part(d, true)) return 'fail'
      while (/[IM]/.test(s[i] ?? ' ')) i++
      return true
    }
    return false
  }
  const spaces = () => { while (i < n && /[ \t]/.test(s[i]!)) i++ }
  while (i < n) {
    while (i < n && /[\s;]/.test(s[i]!)) i++
    if (i >= n) break
    if (s[i] === '}') { i++; continue }
    if (s[i] === '#') { while (i < n && s[i] !== '\n') i++; continue }
    const a = addr()
    if (a === 'fail') return 2
    if (a) {
      spaces()
      if (s[i] === ',') {
        i++; spaces()
        if (s[i] === '+' || s[i] === '~') { i++; digits() } else { const b = addr(); if (b !== true) return 2 }
      }
    }
    spaces()
    while (s[i] === '!') { i++; spaces() }
    const c = s[i++]
    if (c === undefined) return 2
    if (c === '{') continue
    if (c === 's' || c === 'y') {
      const d = s[i++]
      if (!d || d === '\n' || d === '\\') return 2
      if (!part(d, true) || !part(d, false)) return 2
      if (c === 's') {
        const m = /^[a-zA-Z0-9]*/.exec(s.slice(i))![0]
        i += m.length
        if (/[ewW]/.test(m)) return 1
      }
    } else if (c === 'e' || c === 'w' || c === 'W') return 1
    else if (c === 'r' || c === 'R') return 1 // reads any file into the output (A2-6d)
    else if (c === 'a' || c === 'i' || c === 'c') { while (i < n && s[i] !== '\n') { if (s[i] === '\\') i++; i++ } }
    else if (c === ':' || c === 'b' || c === 't' || c === 'T') { while (i < n && !/[;\n}]/.test(s[i]!)) i++ }
    else if (c === 'q' || c === 'Q' || c === 'l' || c === 'L') digits()
    else if (c === 'v') { while (i < n && !/[;\n}]/.test(s[i]!)) i++ }
    else if (!/[dDpPnNgGhHxzF=]/.test(c)) return 2
  }
  return 0
}
/** A sed script with an `e`/`w` command or flag, or that cannot be read in either bracket reading (a parse that fails in both is unreadable: fail closed). */
const sedHits = (script: string): boolean => {
  const a = sedScan(script, true), b = sedScan(script, false)
  return a === 1 || b === 1 || (a === 2 && b === 2)
}
const INLINE_FLAG = /^(?:-[a-zA-Z]*[ceEpr]|--eval|--print|--command|--execute)$/
// words that delete or run programs, and ways to build such a word at run time (\x73, chr(, eval, getattr, importlib, base64)
const DELETES = /\b(?:rmtree|rm_rf|rm_r|rmSync|rmdirSync|rmdir|unlink\w*|remove\w*|delete\w*|trash\w*|erase\w*|shutil|rimraf|shell\s+script|rm\s+-|unlinkSync|truncate|fs\.rm|File\.delete|Remove-Item|system|shell_exec|passthru|proc_open|pcntl_exec|exec\w*|spawn\w*|popen|subprocess|child_process|os\.system|eval|getattr|importlib|__import__|b64decode|atob|chr\(|fromCharCode)|\\x[0-9a-f]{2}|\\u[0-9a-f]{4}|\\[0-7]{3}|`/i
const DELETES_ATTACHED = new RegExp(DELETES.source.replace(/^\\b/, ''), 'i') // `-eunlink q(x)`: no word boundary between the flag letter and the code
/** A script file the interpreter runs (`x.py`, a path, `-m mod`): stdin is then data, not the program. */
export const hasScript = (args: string[]): boolean => args.some((x, i) => (!isFlag(x) && (/\.[A-Za-z]{1,5}$/.test(x) || x.includes('/'))) || x === '-m' || (x === 'eval' && i === 0))
const hasInlineFlag = (args: string[]): boolean => args.some((x) => INLINE_FLAG.test(x) || /^-[a-zA-Z]*[ceEpr]./.test(x) || /^--(?:eval|print|command|execute)=/.test(x))
export const isInterpreter = (name: string): boolean => INLINE.test(name)
/**
 * An interpreter given its program inline in any spelling (`-c code`, `-c'code'`, `-pe'code'`, `deno eval code`): the code is not parsed, so any word that deletes, runs programs or builds a word at run time is a hit (fail closed).
 * Also a hit: inline code with a `$(...)` beside it (the words that run are not all literal).
 */
export const inlineCodeDeletes = (name: string, args: string[], dyn?: boolean): boolean => {
  if (AWK.test(name)) { const p = awkProg(args); return p.bad || p.file || p.texts.some((t) => AWK_BAD.test(t) || awkWrites(t)) }
  if (SED.test(name)) { const p = sedProg(args); return p.bad || p.file || (p.texts.length > 0 && sedHits(p.texts.join("\n"))) }
  if (!INLINE.test(name)) return false
  if (/^(?:node|nodejs|bun|deno)$/i.test(name) && args.some((x) => /^(?:-r|--require|--import|--loader|--experimental-loader|--preload)(?:=|$)/.test(x))) return true // loads a module the command line does not show
  const code = args.filter((x, i) => (i > 0 && INLINE_FLAG.test(args[i - 1])) || /^-[^-]./.test(x) || /^--(?:eval|print|command|execute)=/.test(x) || (name === 'deno' && args[0] === 'eval' && i > 0))
  if (dyn && (code.length || hasInlineFlag(args))) return true
  return code.some((x) => (/^-[^-]./.test(x) ? DELETES_ATTACHED : DELETES).test(x))
}
/** An interpreter that reads its program from stdin (a pipe, here-string, here-doc or `< file`) with no script operand: the code is not in the command line, so it cannot be judged. */
export const interpFed = (u: { name: string; args: string[]; here?: string; from?: Argv; stdinFrom?: true; heredoc?: true }): boolean =>
  INLINE.test(u.name) && !!(u.here !== undefined || u.from || u.stdinFrom || u.heredoc) && !hasScript(u.args) && !hasInlineFlag(u.args)

// ---- A2: programs with an option that runs another program or a script (one table for the floors and the Bot policy) ----
const shortBundle = (x: string, hit: string, stop = ''): boolean => {
  if (!/^-[^-]/.test(x)) return false
  for (const c of x.slice(1)) { if (hit.includes(c)) return true; if (stop.includes(c)) return false }
  return false
}
/** Is `x` (`--name` or `--name=v`) the long option `full` or an abbreviation of it (fail closed from 2 letters)? */
const longPre = (x: string, names: string[]): boolean => {
  if (!x.startsWith('--')) return false
  const n = x.replace(/=[\s\S]*$/, '')
  return n.length >= 4 && names.some((f) => f.startsWith(n))
}
const EDITORS = /^(?:vim|vi|view|ex|nvim|gvim|rvim|rview|nview|vimdiff|nvimdiff|evim|mvim)$/
const SQL_RISK = /^(?:psql|mysql|mariadb|sqlite3?|duckdb|clickhouse-client|litecli|pgcli|mycli|usql)$/
const SQL_DOT = /(?:^|[\s;'"])\.(?:shell|system|read|import|output|once|load|excel|cd|save|backup|log|clone|recover|open|www|testcase|expert|archive)\b/i
const SQL_BS = /\\(?:!|\.|(?:ir?|o|w|g\w*|copy|cd|ef?|ev|setenv|lo_import|lo_export|s|out|write|include|T|P)(?![A-Za-z]))/
const MYSQL_WORDS = /(?:^|[\s;'"])(?:system|source|tee|pager)\s/i
const TAR_RUN = ['--use-compress-program', '--info-script', '--new-volume-script', '--to-command', '--checkpoint-action', '--rsh-command', '--rmt-command', '--remove-files']
const RSYNC_RUN = ['--rsh', '--rsync-path', '--daemon', '--config', '--connect-program']
const SSH_OPT = /ProxyCommand|LocalCommand|KnownHostsCommand|PermitLocalCommand|^Match\b|Include|SecurityKeyProvider|PKCS11Provider/i
const MAKE_LONG = ['--file', '--makefile', '--directory', '--include-dir', '--eval']
const PY_MODULES = /^(?:pytest|unittest|venv|pip|ensurepip|json\.tool|compileall|py_compile|black|ruff|mypy|flake8|isort|build|coverage)$/
/**
 * Why a program is not judged by its name alone: one of its options runs another program, a script or a command line the command does not show (A2-1, A2-2). undefined: nothing of the kind.
 * `fed`: the program reads its input from a pipe, a here-string or `<` (a SQL client then runs a script from data).
 */
export const progRisk = (name: string, args: string[], fed = false): string | undefined => {
  if (EDITORS.test(name)) {
    if (args.some((x) => /^\+(?!\d*$)/.test(x) || shortBundle(x, 'cSsuUwWVil') || (x.startsWith('--') && !/^--(?:version|help|clean|noplugin|not-a-term|nofork)$/.test(x)))) return `${name} with a command, script or startup option runs editor commands (:!sh)`
    return undefined
  }
  if (SQL_RISK.test(name)) {
    if (fed) return `${name} reading a script from input`
    const mysql = /^(?:mysql|mariadb|mycli)$/.test(name), psql = /^(?:psql|pgcli|usql)$/.test(name)
    if (args.some((x) => SQL_DOT.test(x) || SQL_BS.test(x) || (mysql && MYSQL_WORDS.test(x)) || /^(?:-init|-cmd|--init-command|--init|--pager|--tee|--command-file)(?:=|$)/.test(x) || /^--file(?:=|$)/.test(x) || (psql && shortBundle(x, 'f')) || (!psql && /^-f$/.test(x)))) return `${name} running a script file or a dot, backslash or shell command`
    return undefined
  }
  if (name === 'tar' || name === 'bsdtar') {
    const first = args[0] ?? ''
    if (args.some((x) => (longPre(x, TAR_RUN) && x.replace(/=[\s\S]*$/, '') !== '--checkpoint') || shortBundle(x, 'IF', 'fCTXbLNKH')) || (/^[A-Za-z]+$/.test(first) && shortBundle(`-${first}`, 'IF', 'fCTXbLNKH'))) return 'tar with an option that runs a program (-I, -F, --to-command, --checkpoint-action, ...)'
    return undefined
  }
  if (name === 'rsync') return args.some((x) => longPre(x, RSYNC_RUN) || shortBundle(x, 'e')) ? 'rsync with an option that runs a program (-e, --rsh, --rsync-path)' : undefined
  if (name === 'scp' || name === 'sftp') return args.some((x, i) => shortBundle(x, name === 'sftp' ? 'SFD' : 'SF', 'oPilcJBb') || SSH_OPT.test(x) || (/^-o$/.test(args[i - 1] ?? '') && SSH_OPT.test(x))) ? `${name} with an option that runs a program (-S, -F, -o ProxyCommand)` : undefined
  if (name === 'php') return args.some((x) => /^-[RBEF]/.test(x) || /^--run(?:=|$)/.test(x)) ? 'php running code or a file from an option (-R, -B, -E, -F, --run)' : undefined
  if (/^g?make$/.test(name)) return args.some((x) => shortBundle(x, 'CfIE') || longPre(x, MAKE_LONG) || /^(?:\.?SHELL|\.SHELLFLAGS|MAKE|MAKEFLAGS|MAKEFILES|GNUMAKEFLAGS)\+?=/.test(x)) ? 'make with a makefile, directory or shell from its command line (-f, -C, SHELL=)' : undefined
  if (/^(?:python|pypy)[\d.]*$/i.test(name)) {
    for (let i = 0; i < args.length; i++) {
      const x = args[i]!
      if (!isFlag(x) || x === '-') return undefined // the script operand ends the options
      if (x.startsWith('--')) continue
      for (let k = 1; k < x.length; k++) { // a bundle is read letter by letter: `-m mod`, `-mmod`, `-Imod`; `-W` and `-X` take a value
        const ch = x[k]!
        if (ch === 'c') return undefined // inline code: read by inlineCodeDeletes
        if (ch === 'W' || ch === 'X') { if (k === x.length - 1) i++; break }
        if (ch === 'm') {
          const mod = x.slice(k + 1) || args[i + 1] || ''
          return PY_MODULES.test(mod) ? undefined : `python -m ${mod.slice(0, 40) || '(no module)'} runs a module that is not on the list`
        }
      }
    }
    return undefined
  }
  if (name === 'ruby') return args.some((x) => /^--require(?:=|$)/.test(x) || shortBundle(x, 'rI', 'e')) ? 'ruby loading a library or path from an option (-r, -I)' : undefined
  if (name === 'perl') return args.some((x) => shortBundle(x, 'MmI', 'eEi')) ? 'perl loading a module or path from an option (-M, -m, -I)' : undefined
  return undefined
}

// ---- A2-5c: variables a builtin sets ----
const BUILTIN_PLAIN = /^(?:[a-z_][a-z0-9_]*|REPLY|OPTARG|OPTIND|MAPFILE|LINE|INPUT|RESULT)$/
/** Would setting this variable make a program run or change which one runs? Ordinary names (`line`, `i`, `REPLY`) are not. */
const setsProgramVar = (n: string): boolean => {
  const name = n.replace(/\[[\s\S]*$/, '')
  if (/^(?:path|fpath|cdpath|manpath|module_path|npm_config_\w+|\w*_proxy)$/.test(name)) return true
  return !BUILTIN_PLAIN.test(name) && envRuns(`${name}=x`)
}
const valueSkip = (args: string[], valFlags: string): string[] => {
  const ops: string[] = []
  for (let i = 0; i < args.length; i++) {
    const x = args[i]!
    if (x === '--') { ops.push(...args.slice(i + 1)); break }
    if (isFlag(x) && x.length > 1) { if (/^-[A-Za-z]+$/.test(x) && valFlags.includes(x[x.length - 1]!)) i++; continue }
    ops.push(x)
  }
  return ops
}
/** A builtin (or a `${V:=x}` expansion) sets a variable that names a program or its options: the next command runs what was set. */
export const builtinSetRuns = (name: string, args: string[]): boolean => {
  if (args.some((x) => { const m = /\$\{([A-Za-z_]\w*)(?:\[[^\]]*\])?:?=/.exec(x); return !!m && setsProgramVar(m[1]!) })) return true
  if (name === 'printf') return args.some((x, i) => (x === '-v' && setsProgramVar(args[i + 1] ?? '')) || (/^-v./.test(x) && setsProgramVar(x.slice(2))))
  if (name === 'read') return valueSkip(args, 'pnNtudi').some(setsProgramVar)
  if (name === 'mapfile' || name === 'readarray') return valueSkip(args, 'dnOsuCc').some(setsProgramVar)
  if (name === 'getopts') return setsProgramVar(args[1] ?? '')
  if (name === 'let') return args.some((x) => { const m = /^([A-Za-z_]\w*)/.exec(x); return !!m && setsProgramVar(m[1]!) })
  if (name === 'for' || name === 'select') return setsProgramVar(args[0] ?? '')
  return false
}

// ---- A2-3: runners that execute the program after them ----
interface Runner { sub?: RegExp; val?: RegExp; shell?: RegExp; pos?: number; dd?: boolean }
const PKG_VAL = /^(?:-p|--package|--prefix|-w|--workspace|--registry|--userconfig|--cache|--from|--with|--python)$/
/**
 * Runners that run the program after them (`npx tsc`, `uv run sh -c ..`, `bundle exec rake`): judged as if that program stood alone, by the floors and the Bot policy.
 * Not WRAPPERS: peel is read by the Claude Code rules too, which must not change. Project script runners (`pnpm test`, `npm run x`, `yarn x`, `make`, `cargo run`, `go run`) are not here on purpose: they run code the project already holds.
 * `sub`: the subcommand that runs it (otherwise the program is the first word); `shell`: an option that takes a shell string (unreadable); `pos`: operands before the program; `dd`: the program follows `--` when there is one.
 */
const RUNNERS: Record<string, Runner> = {
  npx: { val: PKG_VAL, shell: /^(?:-c|--call)$/ }, bunx: { val: PKG_VAL }, pnpx: { val: PKG_VAL }, uvx: { val: PKG_VAL }, dotenv: { val: /^-[epvcoOP]$/ }, dotenvx: { sub: /^run$/ },
  pnpm: { sub: /^(?:exec|x|dlx)$/, val: PKG_VAL }, yarn: { sub: /^(?:exec|dlx)$/, val: PKG_VAL }, npm: { sub: /^(?:exec|x)$/, val: PKG_VAL, shell: /^(?:-c|--call)$/ }, bun: { sub: /^(?:x|exec)$/, val: PKG_VAL },
  uv: { sub: /^run$/, val: PKG_VAL }, poetry: { sub: /^run$/ }, pipenv: { sub: /^run$/ }, pdm: { sub: /^run$/ }, hatch: { sub: /^run$/ }, rye: { sub: /^run$/ }, pipx: { sub: /^run$/, val: PKG_VAL },
  bundle: { sub: /^exec$/ }, direnv: { sub: /^exec$/, pos: 1 }, mise: { sub: /^(?:exec|x)$/, dd: true }, rtx: { sub: /^(?:exec|x)$/, dd: true },
  asdf: { sub: /^exec$/ }, rbenv: { sub: /^exec$/ }, pyenv: { sub: /^exec$/ }, nodenv: { sub: /^exec$/ }, nvm: { sub: /^exec$/, pos: 1 }, volta: { sub: /^(?:run|exec)$/ },
  devbox: { sub: /^run$/ }, doppler: { sub: /^run$/, dd: true, shell: /^(?:-c|--command)$/ }, op: { sub: /^run$/, dd: true }, 'aws-vault': { sub: /^exec$/, dd: true },
  nix: { sub: /^(?:run|develop)$/, shell: /^(?:-c|--command)$/ }, 'nix-shell': { shell: /^(?:--run|--command)$/ }, conda: { sub: /^run$/ }, micromamba: { sub: /^run$/ }, mamba: { sub: /^run$/ },
}
/** The commands a runner call runs, each as an argv (one per reading of its options, so an option value is never mistaken for the program); `unsure`: a shell string or too many unknown options. undefined: not a runner call (`pnpm test`, `uv pip install`). */
export const runnerInner = (name: string, args: string[]): { cmds: string[][]; unsure?: string } | undefined => {
  if (name === 'open') return args.includes('--args') ? { cmds: [], unsure: 'open --args hands arguments to an app' } : undefined
  if (!Object.hasOwn(RUNNERS, name)) return undefined
  const r = RUNNERS[name]!
  let a = args
  if (r.sub) {
    const k = a.findIndex((x) => r.sub!.test(x))
    if (k < 0 || !a.slice(0, k).every((x, j) => isFlag(x) || isFlag(a[j - 1] ?? ''))) return undefined
    a = a.slice(k + 1)
  }
  if (name === 'nix-shell' && !a.some((x) => r.shell!.test(x.replace(/=[\s\S]*$/, '')))) return undefined
  const out: string[][] = []
  let unsure: string | undefined
  const dd = r.dd ? a.indexOf('--') : -1
  // `alt`: this reading took an unknown option's next word as its value, so what follows may be the program's own options; it only counts when it starts with a program-like word (`npx -y prettier --check .` must not judge `.`)
  const walk = (b: string[], budget: number, alt = false): void => {
    if (!b.length) return
    const x = b[0]!
    if (x === '--') { out.push(b.slice(1)); return }
    if (!isFlag(x)) { if (!alt || /^[A-Za-z][\w.+-]*$/.test(x)) out.push(b.slice(r.pos ?? 0)); return }
    if (r.shell?.test(x.replace(/=[\s\S]*$/, ''))) { if (!alt) unsure = `${name} ${x.slice(0, 20)} takes a shell command line`; return }
    if (x.includes('=')) { walk(b.slice(1), budget, alt); return }
    if (r.val?.test(x)) { walk(b.slice(2), budget, alt); return }
    walk(b.slice(1), budget, alt)
    if (budget > 0) walk(b.slice(2), budget - 1, true)
  }
  if (dd >= 0) out.push(a.slice(dd + 1)); else walk(a, 3)
  for (const c of [...out]) if (c[0] && /\s/.test(c[0])) out.push(...parse(c[0])) // `devbox run "cmd"`: a command line in one word
  return { cmds: out.filter((c) => c.length), ...(unsure ? { unsure } : {}) }
}

// ---- A2-4: write targets that are not literal ----
const ALL_TARGETS = new Set(['tee', 'touch', 'mkdir', 'rmdir', 'rm', 'unlink', 'shred', 'truncate', 'chmod', 'chown', 'chgrp'])
const DEST_TARGETS = new Set(['cp', 'mv', 'install', 'ln', 'rsync'])
/** Programs that write the paths they are given (the Bot policy asks when xargs hands them paths it reads at run time). */
export const WRITER_NAMES: ReadonlySet<string> = new Set([...ALL_TARGETS, ...DEST_TARGETS, 'dd', 'sponge'])
const RESET_LITS = new Set(['read', 'mapfile', 'readarray', 'getopts', 'let', 'for', 'select', 'eval', 'printf', 'unset', 'declare', 'typeset', 'local'])
const outTargets = (argv: string[]): string[] => {
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const m = /^(\d*|&)(>+|<>)([|&]?)([\s\S]*)$/.exec(argv[i]!)
    if (!m) continue
    if (m[3] === '&' && m[4] && /^\d*-?$/.test(m[4])) continue // 2>&1, >&2, >&-: fd dups
    if (m[3] === '&' && !m[4] && /^\d*-?$/.test(argv[i + 1] ?? '')) { i++; continue } // `>& 2`
    out.push(m[4] || (argv[++i] ?? ''))
  }
  return out.filter((t) => !/^\/dev\/(?:null|stdout|stderr|tty)$/.test(t))
}
/**
 * Does a write position in this line hold a word that is not literal (a variable, a command substitution, a glob or brace list)? Write positions: a `>` target, every operand of tee, touch, mkdir, rm, chmod...,
 * the destination of cp, mv, install, ln and rsync (not the sources: `cp $f dest/` is fine), `dd of=`, the files of `sed -i`, and anything a writer does after `cd` to such a word. xargs hands a writer paths it reads at run time.
 * A variable the same line first set to a plain literal is read as that literal (`lits`: the caller path-checks it).
 */
/** A git global `-C`, `--git-dir` or `--work-tree` whose value is a variable: the directory is unknown, so a relative write target lands anywhere (same as a dynamic `cd`). */
const gitDirDyn = (args: string[], dynamic: (w: string) => boolean): boolean => {
  for (let i = 0; i < args.length && isFlag(args[i]!); i++) {
    const x = args[i]!
    if (x === '--') break
    if (/^(?:-C|--git-dir|--work-tree)$/.test(x)) { if (dynamic(args[i + 1] ?? '')) return true; i++ } else if (/^--(?:git-dir|work-tree)=/.test(x)) { if (dynamic(x.slice(x.indexOf('=') + 1))) return true } else if (/^-C./.test(x)) { if (dynamic(x.slice(2))) return true } else if (GIT_VALUE_OPT.test(x)) i++
  }
  return false
}
export const writeVars = (cmd: string): { dyn: boolean; lits: string[] } => {
  const vars = new Map<string, string>(), lits: string[] = []
  let dyn = false, cdDyn = false, built = false // built: the simple command being read holds a `$(...)`, so an empty word may stand for its output
  const dynamic = (w: string): boolean => {
    const m = /^\$\{?([A-Za-z_]\w*)\}?((?:\/[^$*?[{`]*)?)$/.exec(w)
    if (m && vars.has(m[1]!)) { lits.push(vars.get(m[1]!)! + m[2]); return false }
    return w === '' ? built : dynWord(w) // `sed -i '' f`: an empty argument is a literal
  }
  const assign = (w: string, built: boolean | undefined): void => {
    const m = /^([A-Za-z_]\w*)(\[[\s\S]*?\])?(\+?)=([\s\S]*)$/.exec(w)
    if (!m) return
    if (built || m[2] || m[3] || /[\s$*?[{`(]/.test(m[4]!)) vars.delete(m[1]!); else vars.set(m[1]!, m[4]!) // `built`: the value came from a command substitution, which parse leaves out of the word
  }
  for (const argv of parse(cmd.replace(/(>>?)\|(?!\|)/g, '$1'))) { // `>|` and `>>|` are write redirects (parse would read the `|` as a pipe)
    const a = [...argv] as Argv
    a.dyn = (argv as Argv).dyn
    built = !!a.dyn
    dropKeywords(a)
    if (a.length && a.every((x) => ASSIGN.test(x))) { a.forEach((x) => assign(x, a.dyn)); continue }
    if (a.length && EXPORTERS.test(a[0]!)) a.slice(1).forEach((x) => assign(x, a.dyn))
    for (const t of outTargets(a)) if (cdDyn || dynamic(t)) dyn = true
    const u = unwrap(a)
    if (!u || u.unsure) continue
    const { name, args } = u
    if (RESET_LITS.has(name)) vars.clear()
    if (name === 'cd' || name === 'pushd') { if (a.dyn || args.some((x) => !isFlag(x) && dynamic(x))) cdDyn = true; continue }
    const isWriter = WRITER_NAMES.has(name) || ((name === 'sed' || name === 'perl') && args.some((x) => x === '--in-place' || x.startsWith('--in-place=') || (/^-[^-]/.test(x) && short(x, 'i'))))
    if (name === 'git') { const g = gitSub(args), ts = gitWriteTargets(g.sub, g.rest); if ((cdDyn || a.dyn || gitDirDyn(args, dynamic)) && ts.length) dyn = true; else if (ts.some((t) => dynamic(t))) dyn = true; continue } // A2-6f: a git file-write option whose value is a variable
    if (!isWriter) continue
    if (cdDyn || a.dyn) dyn = true
    const ops: string[] = []
    let rest = false
    for (const x of args) { if (!rest && x === '--') rest = true; else if (rest || !isFlag(x)) ops.push(x) }
    if (ALL_TARGETS.has(name) || name === 'sed' || name === 'perl' || name === 'sponge') { if (args.some((x) => dynamic(x))) dyn = true }
    else if (DEST_TARGETS.has(name)) {
      if (ops.length && dynamic(ops[ops.length - 1]!)) dyn = true
      args.forEach((x, i) => { const v = /^(?:-t|--target-directory)$/.test(x) ? args[i + 1] ?? '' : /^--target-directory=/.test(x) ? x.slice(19) : /^-t./.test(x) ? x.slice(2) : undefined; if (v !== undefined && dynamic(v)) dyn = true })
    } else if (name === 'dd' && args.some((x) => /^of=/.test(x) && dynamic(x.slice(3)))) dyn = true
  }
  return { dyn, lits }
}

const check = (argv: string[]): boolean => {
  const u = unwrap(argv)
  if (!u) return false
  if (u.unsure) return true // fails closed: a floor hit
  const { name, args } = u
  if (SHELL_NAMES.includes(name)) {
    const sp = shellProgram(u)
    return !!sp && (!!sp.open || isDestructive(sp.text))
  }
  if (name === 'eval') return isDestructive(args.join(' '))
  { // runners: `npx node -e ...`, `pnpm exec`, `uv run`, `bundle exec`, `direnv exec` run the program after them
    const ri = runnerInner(name, args)
    if (ri && (ri.unsure || ri.cmds.some(check))) return true
  }
  if (progRisk(name, args, !!(u.here !== undefined || u.from || u.stdinFrom || u.heredoc)) || builtinSetRuns(name, args)) return true
  if (inlineCodeDeletes(name, args, u.dyn) || interpFed(u)) return true
  const ex = execRuns(name, args)
  if (ex && (ex.open || ex.cmds.some(check))) return true
  if (NAMES.has(name) || name.startsWith('mkfs')) return true
  if (name === 'rm') return rm(args)
  if (name === 'find') return args.some((x) => /^-(?:delete|fprint\w*|fls)$/.test(x))
  if (name === 'tar') return args.some((x) => /^--(?:remove-files|to-command|use-compress-program|checkpoint-action)/.test(x))
  if (name === 'git') return git(args)
  if (name === 'dd') return args.some((x) => x.startsWith('of='))
  if (name === 'rsync') return args.some((x) => /^--(?:del|remove|delete|remove-source-files|remove-sent-files)/.test(x))
  if (name === 'diskutil') return args.some((x) => /^(?:erase|secureErase|partition|repartition|reformat|zeroDisk|randomDisk|appleRAID|coreStorage)/i.test(x)) || (args[0]?.toLowerCase() === 'apfs' && /^(?:delete|erase)/i.test(args[1] ?? ''))
  if (name === 'launchctl') return args.some((x) => /^(?:remove|unload|bootout|disable|kill)$/.test(x))
  if (['chmod', 'chown', 'chgrp'].includes(name)) return args.some((x) => x === '--recursive' || short(x, 'R')) && args.some((x) => /^(?:\/|~|\$HOME)\/?$/.test(x) || (x.startsWith('/') && !/^(?:\/private)?\/(?:tmp|var\/folders)(?:\/|$)/.test(x)))
  if (name === 'docker' || name === 'podman') return docker(args)
  if (name === 'kill') return args.some((x, i) => /^-(?:9|KILL|SIGKILL)$/i.test(x) || ((x === '-s' || x === '-n') && /^(?:9|KILL|SIGKILL)$/i.test(args[i + 1] ?? '')))
  if (SQL_CLIENTS.has(name) || /^(?:DROP|TRUNCATE|DELETE)$/i.test(name)) return SQL.test([name, ...args].join(' '))
  return false
}

/** A shell command that pulls a page into its output (curl or wget at command position, after a pipe, `;`, `&`, `(` or `$(`): the output is a stranger's words and taints the turn. */
// ponytail: indirect fetchers (python, node, gh api, git, package managers) and obfuscation slip past; widen only with a measured miss, since every hit costs the owner a card.
export const FETCHES_OUTSIDE = /(?:^|[|;&(`]|\$\()\s*(?:sudo\s+)?(?:curl|wget)\b/i

export const isDestructive = (cmd: string): boolean => parse(cmd).some(check) || writeVars(cmd).dyn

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
  const ri = runnerInner(name, args)
  if (ri && (ri.unsure || ri.cmds.some(clobber))) return true
  if (progRisk(name, args, !!(u.here !== undefined || u.from || u.stdinFrom || u.heredoc)) || builtinSetRuns(name, args) || inlineCodeDeletes(name, args, u.dyn)) return true // the same hits as the floors: a program the command line does not show can overwrite anything
  if (name === 'install') return !args.some((x) => x === '-d' || x === '--directory' || short(x, 'd')) // like cp: the destination may exist (A2-6a)
  if (name === 'rm' || name === 'unlink' || name === 'truncate') return true
  if (name === 'mv' || name === 'cp') return unlessNoClobber(args)
  if (name === 'tee') return !args.some((x) => x === '--append' || short(x, 'a'))
  if (name === 'sed' || name === 'perl') return args.some((x) => x === '--in-place' || x.startsWith('--in-place=') || (/^-[^-]/.test(x) && short(x, 'i')))
  if (name === 'ln') return args.some((x) => x === '--force' || short(x, 'f'))
  return false
}

/** Ask first only: the stricter tripwire. Any shell command that deletes or overwrites a file, even one plain file (`rm x`, `mv a b`, `echo > f`), not just the bulk/force shapes of `isDestructive`. */
// ponytail: mv/cp/`>` cannot tell an existing target from a new one (the Mac's disk is not ours), so they all count; -n, `>>` and /dev sinks are the escapes. Not covered: interpreters (python, node, osascript), scripts, git rm, rsync, install, `>|` and `>&file` split by the tokeniser, ${VAR} and aliases.
export const clobbersFiles = (cmd: string): boolean => overwritesByRedirect(cmd) || parse(cmd).some(clobber) || writeVars(cmd).dyn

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
