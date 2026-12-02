/** A tripwire, not a sandbox: obvious delete/reset/force shapes in a shell command. A clever command can slip past; the approval modes still apply. */
// ponytail: no ${VAR} expansion, aliases, functions, here-docs or process substitution; $(...) is paren-counted without quote awareness. Fails open on unknown shapes.

/** Tokenise into simple commands (argv lists); quotes are removed, $(...) and backticks are parsed as their own commands. */
export const parse = (s: string): string[][] => {
  const out: string[][] = []
  let cur: string[] = [], w = '', has = false
  const word = () => { if (has) cur.push(w); w = ''; has = false }
  const cmd = () => { word(); if (cur.length) out.push(cur); cur = [] }
  const subst = (i: number, close: string): number => {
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
    else if (';&|\n()'.includes(c)) { cmd(); i++ }
    else if ((c === '{' || c === '}') && !has && (i + 1 >= s.length || /[\s;]/.test(s[i + 1]))) { cmd(); i++ }
    else if (/\s/.test(c)) { word(); i++ }
    else { w += c; has = true; i++ }
  }
  cmd()
  return out
}

const ASSIGN = /^[A-Za-z_]\w*=/
const GLOB = /[*?[]|^\{\}$/
const WRAP = new Set(['sudo', 'doas', 'env', 'command', 'builtin', 'exec', 'nice', 'nohup', 'time', 'timeout', 'ionice', 'xargs', 'busybox', 'xcrun'])
const ARGFLAGS: Record<string, string[]> = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-r', '-t', '-U', '-D'], doas: ['-u', '-C'], env: ['-u', '-C', '-S'], timeout: ['-s', '-k'],
  nice: ['-n'], ionice: ['-c', '-n', '-p'], xargs: ['-n', '-I', '-P', '-L', '-d', '-s', '-E', '-a'],
}
const NAMES = new Set(['rmdir', 'shred', 'truncate', 'killall', 'pkill', 'shutdown', 'reboot', 'halt', 'poweroff'])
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
  return sub === 'filter-branch'
}

const docker = (a: string[]): boolean => {
  const [s, t] = a.filter((x) => !isFlag(x))
  const fl = (set: string, long: string) => a.some((x) => x === long || short(x, set))
  if (s === 'system' || s === 'container' || s === 'volume') return t === 'prune' || (s === 'volume' && t === 'rm') || (s === 'container' && t === 'rm' && fl('f', '--force'))
  if (s === 'image') return t === 'prune' && fl('a', '--all')
  return s === 'rm' && fl('f', '--force')
}

/** Program and args of one simple command with redirections, VAR=x prefixes and wrappers (sudo, env, xargs...) stripped. */
export const unwrap = (argv: string[]): { name: string; args: string[] } | undefined => {
  const a: string[] = []
  // ponytail: redirections are dropped by shape, so a quoted '>' operand is dropped too
  for (let k = 0; k < argv.length; k++) {
    if (!/^\d*[<>]/.test(argv[k])) a.push(argv[k])
    else if (/^\d*[<>]+$/.test(argv[k])) k++
  }
  let xargs = false
  for (;;) {
    while (a.length && ASSIGN.test(a[0])) a.shift()
    const w = a.length ? base(a[0]) : ''
    if (!WRAP.has(w)) break
    a.shift()
    while (a.length && (isFlag(a[0]) || (w === 'env' && ASSIGN.test(a[0])))) {
      const f = a.shift()!
      if (f === '--') break
      if (w === 'command' && /^-[vV]/.test(f)) return undefined
      if (ARGFLAGS[w]?.includes(f)) a.shift()
    }
    if (w === 'timeout') a.shift()
    if (w === 'xargs') xargs = true
  }
  if (!a.length) return undefined
  const args = a.slice(1)
  if (xargs) args.push('*') // appended paths are unknown and many: treated as a glob
  return { name: base(a[0]), args }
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

const check = (argv: string[]): boolean => {
  const u = unwrap(argv)
  if (!u) return false
  const { name, args } = u
  if (['sh', 'bash', 'zsh', 'dash', 'ksh'].includes(name)) {
    const i = args.findIndex((x) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x))
    return i >= 0 && i + 1 < args.length && parse(args[i + 1]).some(check)
  }
  if (name === 'eval') return parse(args.join(' ')).some(check)
  if (NAMES.has(name) || name.startsWith('mkfs')) return true
  if (name === 'rm') return rm(args)
  if (name === 'find') {
    if (args.includes('-delete')) return true
    return args.some((x, i) => {
      if (!['-exec', '-execdir', '-ok', '-okdir'].includes(x)) return false
      const sub = args.slice(i + 1), end = sub.findIndex((y) => y === ';' || y === '+')
      return check(end < 0 ? sub : sub.slice(0, end))
    })
  }
  if (name === 'git') return git(args)
  if (name === 'dd') return args.some((x) => x.startsWith('of='))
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
  const { name, args } = u
  if (['sh', 'bash', 'zsh', 'dash', 'ksh'].includes(name)) {
    const i = args.findIndex((x) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x))
    return i >= 0 && i + 1 < args.length && clobbersFiles(args[i + 1])
  }
  if (name === 'eval') return clobbersFiles(args.join(' '))
  if (name === 'rm' || name === 'unlink' || name === 'truncate') return true
  if (name === 'mv' || name === 'cp') return unlessNoClobber(args)
  if (name === 'tee') return !args.some((x) => x === '--append' || short(x, 'a'))
  if (name === 'sed' || name === 'perl') return args.some((x) => x === '--in-place' || x.startsWith('--in-place=') || (/^-[^-]/.test(x) && short(x, 'i')))
  if (name === 'ln') return args.some((x) => x === '--force' || short(x, 'f'))
  if (name === 'find') return args.some((x, i) => ['-exec', '-execdir', '-ok', '-okdir'].includes(x) && clobber(args.slice(i + 1)))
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
