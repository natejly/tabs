import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { HARDEN, repoExecPairs } from '../claude-code/git.js'
import { real } from '../claude-code/realpath.js'
import { resolveIn } from './home.js'
import { pathValues, segments } from './policy.js'

// Git for a command the owner approved. It uses the owner's sign-in in a repository the Bot set up, so git does what the approval card shows: the repository's own hooks, aliases and helper programs stay off.

/** Each folder's git settings are read before the command starts, so it may not name any number of them. */
const FOLDERS_MAX = 40
interface Setting { own: boolean; key: string; value: string }
/** Every git setting that counts in `cwd`; `own`: from the owner's files, not the repository's. Undefined without git, or without the folder. */
async function settingsAt(cwd: string, env: NodeJS.ProcessEnv): Promise<Setting[] | undefined> {
  try {
    const f = String((await promisify(execFile)('git', ['config', '--show-scope', '--null', '--list'], { cwd, env, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 })).stdout).split('\0')
    return Array.from({ length: f.length >> 1 }, (_, i) => { const s = f[2 * i + 1]!, n = s.indexOf('\n'); return { own: /^(global|system)$/.test(f[2 * i]!), key: n < 0 ? s : s.slice(0, n), value: n < 0 ? '' : s.slice(n + 1) } })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new Error(`The git settings in ${path.basename(cwd)} could not be read, so nothing was run.`)
  }
}

/** Where a command works: `cwd` and each folder in the home that it names. `other`: it names a repository there for something else than to go to it, so perhaps to push to it. */
function foldersOf(home: string, cwd: string, command: string): { at: string[]; other: boolean } {
  const at = [cwd]
  let other = false
  for (const seg of segments(command)) for (const [i, word] of seg.entries()) for (const v of pathValues(word)) for (const from of [...at]) for (const p of [path.resolve(from, v), path.resolve(from, `${v}.git`)]) { // git takes `x` for `x.git` too
    let dir: string
    try { if (!fs.statSync(p).isDirectory()) continue; dir = resolveIn(home, p) } catch { continue }
    if (!/^(cd|-C)$/.test(seg[i - 1] ?? '') && ['.git', 'HEAD'].some((n) => fs.existsSync(path.join(dir, n)))) other = true
    if (!at.includes(dir) && at.push(dir) > FOLDERS_MAX) throw new Error('That command names too many folders to check, so nothing was run.')
  }
  return { at, other }
}

/** Connection settings that a repository does not choose where the owner's sign-in is used. Empty certificates fail the connection; no value here loosens one. */
const CONNECTION: Record<string, string> = { proxy: '', sslverify: 'true', sslcainfo: '', sslcapath: '', savecookies: 'false' }
/** What takes the place of a setting that a repository made itself, where one is needed on top of repoExecPairs. */
function insteadOf({ key, value }: Setting): [string, string][] {
  const last = key.slice(key.lastIndexOf('.') + 1)
  if (key.startsWith('alias.')) return [[key, '']]
  if (/^submodule\..*\.update$/.test(key) && value.startsWith('!')) return [[key, 'checkout']]
  return key.startsWith('http.') && Object.hasOwn(CONNECTION, last) ? [[key, CONNECTION[last]!]] : []
}

/** An address git takes for a folder on this computer, not `https://...` or `host:path`. */
const isFolder = (url: string): boolean => /^file:/i.test(url) || !/^([a-z][a-z0-9+.-]*:\/\/|[^/]+:)/i.test(url)
/** The folders on this computer that the repository at `cwd` can push to. */
function pushFolders(cwd: string, settings: Setting[]): string[] {
  const set = settings.filter((s) => !s.own), of = (re: RegExp) => set.flatMap((s) => { const m = re.exec(s.key); return m ? [{ name: m[1] ?? '', value: s.value }] : [] })
  const urls = of(/^remote\.(.+)\.(?:url|pushurl)$/), names = urls.map((u) => u.name)
  const all = [...urls.map((u) => u.value), ...of(/^url\.(.+)\.(?:insteadof|pushinsteadof)$/).map((u) => u.name), ...of(/^(?:branch\..+\.(?:remote|pushremote)|remote\.pushdefault)$/).map((u) => u.value).filter((v) => !names.includes(v))]
  return all.filter(isFolder).map((u) => real(path.resolve(cwd, u.replace(/^file:\/\//i, ''))))
}

/**
 * What the environment of an approved command gets on top of `env`. `sources`: the repositories on this computer that the owner allowed the Bot to clone.
 * Only those can be pushed to as a folder: a push also runs the hooks of the repository it goes to.
 */
export async function approvedGit(env: NodeJS.ProcessEnv, home: string, cwd: string, command: string, sources: string[]): Promise<NodeJS.ProcessEnv> {
  const { at, other } = foldersOf(real(home), real(cwd), command)
  const pairs: [string, string][] = [...HARDEN.fixed.filter(([, v]) => v), ['push.recurseSubmodules', 'no']] // the empty ones only matter where a repository sets them, and those are emptied below
  const targets: string[] = []
  let owner: Setting[] = []
  for (const dir of at) {
    const settings = await settingsAt(dir, env)
    if (!settings) continue
    if (dir === at[0]) owner = settings.filter((s) => s.own)
    pairs.push(...await repoExecPairs(dir), ...settings.filter((s) => !s.own).flatMap(insteadOf))
    targets.push(...pushFolders(dir, settings))
  }
  // An empty helper clears the list, and the owner's own helpers follow, those for one site too (what `gh auth setup-git` writes).
  pairs.push(['core.sshCommand', owner.filter((s) => s.key === 'core.sshcommand').at(-1)?.value || 'ssh'], ['credential.helper', ''], ...owner.filter((s) => /^credential\.(.+\.)?helper$/.test(s.key)).map((s): [string, string] => [s.key, s.value]))
  const allowed = sources.map(real), folders = targets.length > 0 && !other && targets.every((d) => allowed.includes(d))
  return {
    GIT_CONFIG_COUNT: String(pairs.length), ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
    GIT_ALLOW_PROTOCOL: `http:https:ssh:git${folders ? ':file' : ''}`,
    GIT_PROXY_COMMAND: '', // core.gitProxy: the first one set counts, so it cannot be emptied as a setting
  }
}
/** Said after git's own message when an approved push went to a folder it may not go to. */
export const pushNote = (output: string): string => (/transport 'file' not allowed/.test(output) ? "\nAn approved push goes to a web or ssh address, or to a repository on this computer that the owner allowed as a clone source, not to a folder on the Bot's computer.\n" : '')
