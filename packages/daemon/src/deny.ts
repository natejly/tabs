import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, sep } from 'node:path'
import { APP_PROFILES, HOME_SECRETS } from '@boathouse/protocol'
import { chosenRoots } from '@boathouse/protocol/dataroot'
import { dataRoot } from './settings.js'

export const DENIED_PATH = 'Tabs never touches that location'
/** Said for the other tripwires; 19 of the week's host_shell errors were this bare text and the Bot retried variants, so it names what is blocked and says not to. */
export const DENIED_COMMAND = 'That command is blocked on this computer (sudo, .env files, credential, browser-data and coding-tool sign-in folders, shell history, keychain access, disk erase, a recursive delete of home or /). Do not retry a variant; do it another way, or tell the owner what you need.'
/** Said when a command names Tabs' own data folder: tells the Bot what to do instead of leaving it to retry. */
export const DENIED_DATA_ROOT = "Tabs' data folder is off-limits to commands; use library_export to get a copy of a Library file."

export interface DenyCtx { home?: string; dataRoot?: string }

/** Home-relative places inside a protected folder that hold no sign-in and stay usable: what the app hands a Bot or the owner, project checkouts, and the coding tools' own programs. */
const OPEN = [
  ...APP_PROFILES.flatMap((p) => ['bot-downloads', 'Delivered'].map((d) => `${p}${p.includes('@') ? '/desktop' : ''}/${d}`)),
  '.codex/worktrees', '.cursor/worktrees', '.grok/worktrees', '.t3/worktrees', '.local/share/opencode/worktree', '.gemini/antigravity/scratch',
  '.codex/packages', '.grok/bin',
]
/** Home-relative locations: protocol's shared list, then this side's own. Those are the sign-in files in folders only the coding side refuses whole (HOME_SECRETS_CODING_ONLY). `prefix` entries also match siblings that start with the name (e.g. .credentials.json). */
const HOME_REL: { rel: string; prefix?: boolean; open?: string[] }[] = [
  ...HOME_SECRETS.map((rel) => ({ rel, open: OPEN.filter((o) => o.startsWith(`${rel}/`)).map((o) => o.slice(rel.length + 1)) })),
  { rel: '.claude/.credentials', prefix: true }, { rel: '.docker/config.json' }, { rel: '.cache/huggingface/token' }, { rel: '.cache/huggingface/stored_tokens' }, { rel: '.terraform.d/credentials.tfrc.json' },
]

const real = (p: string) => { try { return existsSync(p) ? realpathSync(p) : p } catch { return p } } // most of the list is not on any one computer, and a thrown ENOENT per entry is slow
const isEnvFile = (p: string) => /^\.env(\.(?!example$|sample$|template$)[\w.-]+)?$/.test(basename(p))

function roots(ctx: DenyCtx) {
  const home = ctx.home ?? homedir()
  const data = ctx.dataRoot ?? dataRoot()
  const list = HOME_REL.map((e) => ({ rel: e.rel, prefix: !!e.prefix, open: e.open ?? [], abs: join(home, e.rel), tilde: true }))
  // data root under home also gets the ~/ and $HOME/ spellings (default ~/.boathouse)
  const datas = [data, ...chosenRoots(home)]
  for (const d of datas) list.push({ rel: d.startsWith(home + sep) ? d.slice(home.length + 1) : '', prefix: false, open: [], abs: d, tilde: d.startsWith(home + sep) })
  return { home, list, dataRels: new Set(['.grokbot', '.grokbot-clone', '.boathouse', data.startsWith(home + sep) ? data.slice(home.length + 1) : '\0']), datas }
}

/** `realPath` must already be symlink-resolved. Matches the lexical and the realpath'd form of each protected root. */
export function deniedPath(realPath: string, ctx: DenyCtx = {}): boolean {
  if (isEnvFile(realPath)) return true
  const { list } = roots(ctx)
  const under = (d: string) => realPath === d || realPath.startsWith(d + sep)
  for (const r of list) for (const abs of new Set([r.abs, real(r.abs)])) {
    if (under(abs) && !r.open.some((o) => under(join(abs, o)))) return true
    if (r.prefix && realPath.startsWith(abs)) return true
  }
  return false
}

/** A path as a pattern for command text, where a space may be written `\ `. END: the name stops there, so `~/.config/op` is not `~/.config/opera`. */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\\\? ')
const END = '(?![\\w.-]|\\\\ )'
/** The rest of a shell word: `\ ` or a quoted part keeps a space in it. */
const WORD = String.raw`(?:\\[^]|"(?:\\[^]|[^"\\])*"|'[^']*'|\S)*`
/** The same after a path that began in a quote (the key): up to that quote's partner, then to the end of the word. */
const REST: Record<string, RegExp> = { '': new RegExp(`^${WORD}`), '"': new RegExp(String.raw`^(?:\\[^]|[^"\\])*"?${WORD}`), "'": new RegExp(`^[^']*'?${WORD}`) }
/** Does the protected folder named at `start`..`end` go on into one of its open folders, and stay there? A `..` later in the same word may lead back out, so that counts as the protected folder. */
function staysOpen(cmd: string, start: number, end: number, open: string[]): boolean {
  const rest = cmd.slice(end)
  if (!open.length || !new RegExp(`^/(?:${open.map(esc).join('|')})${END}`).test(rest)) return false
  const quote = /(["'])[^\s"']*$/.exec(cmd.slice(0, start))?.[1] ?? '' // with a space in between, the quote holds a whole script (`sh -c 'cp ~/x ../y'`), not this path
  const word = REST[quote]!.exec(rest)![0].replace(/\\\n|["'\\{}]/g, '') // so `".."` and `{../x,y}` read as `..` too
  return !/[/,]\.\./.test(word)
}
const CMD: RegExp[] = [
  /\bsecurity\s+(find|dump|export)-/,
  /dump-keychain/,
  /\bcsrutil\b/,
  /\bdiskutil\s+(erase|zero|secureErase)/,
  /\bmkfs/,
  /\bdd\b.*\bof=\/dev\//,
  /\brm\s+(-\S+\s+)*-\w*[rR]\w*\s+(-\S+\s+)*(\/|~|\$HOME|\$\{HOME\})\/?\*?(\s|$|[;&|])/,
  /\blaunchctl\s+(load|bootstrap|unload|bootout)/,
  /\bdefaults\s+write\b.*(grokbot|boathouse)/i,
  /\bosascript\b.*(System Events|keystroke)/,
  /\bosascript\b.*\bMessages\b/i, // texting goes through the Messages tools (approval + hold), not a shell script
  /(^|[\s;&|(`])sudo\s/,
  /(^|[\s/'"=])\.env(\.(?!example\b|sample\b|template\b)[\w.-]+)?(?![\w.-])/,
]

/**
 * Shell-command deny check. This is a TRIPWIRE, NOT A SANDBOX: it catches literal references to protected
 * locations and a few destructive patterns. Variable indirection, globbing, base64, `cd` + relative paths, etc.
 * all bypass it. The real boundaries are the permission level, localRoot scoping for file ops, and env scrubbing.
 */
export function deniedCommand(cmd: string, ctx: DenyCtx = {}): boolean {
  return commandDenial(cmd, ctx) !== undefined
}

/** The refusal text for a denied command (the data folder gets its own, actionable one), or undefined when allowed. Same matching as `deniedCommand`. */
export function commandDenial(cmd: string, ctx: DenyCtx = {}): string | undefined {
  const { list, dataRels, datas } = roots(ctx)
  let other = CMD.some((re) => re.test(cmd))
  for (const r of list) {
    const forms = [r.abs, real(r.abs)]
    if (r.tilde) forms.push(`~/${r.rel}`, `$HOME/${r.rel}`, `\${HOME}/${r.rel}`)
    for (const f of forms) {
      const named = [...cmd.matchAll(new RegExp(esc(f) + (r.prefix ? '' : END), 'g'))]
      if (named.every((m) => staysOpen(cmd, m.index, m.index + m[0].length, r.open))) continue
      if (datas.includes(r.abs) || dataRels.has(r.rel)) return DENIED_DATA_ROOT // wins over the generic rules: `cat ~/.boathouse/.env` is a data-folder read first
      other = true
    }
  }
  return other ? DENIED_COMMAND : undefined
}
