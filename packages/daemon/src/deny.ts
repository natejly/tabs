import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, sep } from 'node:path'
import { dataRoot } from './settings.js'

export const DENIED_PATH = 'Tabs never touches that location'
/** Said for the other tripwires; 19 of the week's host_shell errors were this bare text and the Bot retried variants, so it names what is blocked and says not to. */
export const DENIED_COMMAND = 'That command is blocked on this computer (sudo, .env files, credential and browser-data folders, keychain access, disk erase, a recursive delete of home or /). Do not retry a variant; do it another way, or tell the owner what you need.'
/** Said when a command names Tabs' own data folder: tells the Bot what to do instead of leaving it to retry. */
export const DENIED_DATA_ROOT = "Tabs' data folder is off-limits to commands; use library_export to get a copy of a Library file."

export interface DenyCtx { home?: string; dataRoot?: string }

/** Home-relative locations; `prefix` entries also match siblings that start with the name (e.g. .credentials.json). */
const HOME_REL: { rel: string; prefix?: boolean }[] = [
  { rel: '.grokbot' }, { rel: '.grokbot-clone' }, { rel: '.boathouse' }, { rel: '.ssh' }, { rel: '.gnupg' }, { rel: '.aws' }, { rel: '.config/gcloud' },
  { rel: 'Library/Keychains' },
  { rel: 'Library/Application Support/Google/Chrome' },
  { rel: 'Library/Application Support/BraveSoftware' },
  { rel: 'Library/Application Support/Firefox' },
  { rel: 'Library/Safari' }, { rel: 'Library/Cookies' }, { rel: 'Library/Messages' }, { rel: 'Library/Application Support/AddressBook' },
  { rel: '.claude/.credentials', prefix: true },
  { rel: '.npmrc' }, { rel: '.netrc' }, { rel: '.git-credentials' }, { rel: '.config/gh' }, { rel: '.docker/config.json' }, { rel: '.kube/config' },
  { rel: '.pypirc' }, { rel: '.cargo/credentials.toml' }, { rel: '.config/op' }, { rel: '.claude.json' }, { rel: 'Library/Mail' },
  { rel: 'Library/Application Support/Arc' }, { rel: 'Library/Application Support/Chromium' }, { rel: 'Library/Application Support/Vivaldi' }, { rel: 'Library/Application Support/com.operasoftware.Opera' }, { rel: 'Library/Application Support/net.imput.helium' }, { rel: 'Library/Application Support/zen' }, { rel: 'Library/Containers/com.apple.Safari' }, { rel: 'Library/Application Support/Microsoft Edge' }, { rel: 'Library/Application Support/Slack' }, { rel: 'Library/Application Support/1Password' },
  // Linux: browser profiles (incl. snap), keyrings, password stores, chat and mail clients. .ssh, .gnupg, .aws, .config/gcloud, .config/gh and .config/op above already cover Linux.
  { rel: '.config/google-chrome' }, { rel: '.config/chromium' }, { rel: '.config/BraveSoftware' }, { rel: '.config/microsoft-edge' }, { rel: '.mozilla' },
  { rel: 'snap/chromium' }, { rel: 'snap/firefox' }, { rel: '.local/share/keyrings' }, { rel: '.password-store' },
  { rel: '.config/Slack' }, { rel: '.config/1Password' }, { rel: '.thunderbird' },
]

const real = (p: string) => { try { return realpathSync(p) } catch { return p } }
const isEnvFile = (p: string) => /^\.env(\.(?!example$|sample$|template$)[\w.-]+)?$/.test(basename(p))

function roots(ctx: DenyCtx) {
  const home = ctx.home ?? homedir()
  const data = ctx.dataRoot ?? dataRoot()
  const list = HOME_REL.map((e) => ({ rel: e.rel, prefix: !!e.prefix, abs: join(home, e.rel), tilde: true }))
  // data root under home also gets the ~/ and $HOME/ spellings (default ~/.boathouse)
  list.push({ rel: data.startsWith(home + sep) ? data.slice(home.length + 1) : '', prefix: false, abs: data, tilde: data.startsWith(home + sep) })
  return { home, list, dataRels: new Set(['.grokbot', '.grokbot-clone', '.boathouse', data.startsWith(home + sep) ? data.slice(home.length + 1) : '\0']), data }
}

/** `realPath` must already be symlink-resolved. Matches the lexical and the realpath'd form of each protected root. */
export function deniedPath(realPath: string, ctx: DenyCtx = {}): boolean {
  if (isEnvFile(realPath)) return true
  const { list } = roots(ctx)
  for (const r of list) for (const abs of new Set([r.abs, real(r.abs)])) {
    if (realPath === abs || realPath.startsWith(abs + sep)) return true
    if (r.prefix && realPath.startsWith(abs)) return true
  }
  return false
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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
  const { list, dataRels, data } = roots(ctx)
  let other = CMD.some((re) => re.test(cmd))
  for (const r of list) {
    const forms = [r.abs, real(r.abs)]
    if (r.tilde) forms.push(`~/${r.rel}`, `$HOME/${r.rel}`, `\${HOME}/${r.rel}`)
    for (const f of forms) {
      if (!new RegExp(esc(f) + (r.prefix ? '' : '(?![\\w.-])')).test(cmd)) continue
      if (r.abs === data || dataRels.has(r.rel)) return DENIED_DATA_ROOT // wins over the generic rules: `cat ~/.boathouse/.env` is a data-folder read first
      other = true
    }
  }
  return other ? DENIED_COMMAND : undefined
}
