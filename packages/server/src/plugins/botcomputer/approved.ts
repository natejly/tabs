import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { execPairsOf, HARDEN } from '../../gitenv.js'
import { real } from '../claude-code/realpath.js'
import { resolveIn } from './home.js'
import { repositorySearch, topOf } from './nested.js'
import { plainSteps, tripsOf, type Trip } from './plaincommand.js'
import { pathValues, segments } from './policy.js'

// Git for a command the owner approved. It uses the owner's sign-in in a repository the Bot set up, so git does what the approval card shows: the repository's own hooks, aliases, helper programs and connection settings stay off.

type Env = NodeJS.ProcessEnv
const git = async (args: string[], cwd: string, env: Env): Promise<string> => String((await promisify(execFile)('git', args, { cwd, env, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 })).stdout)

/** What a message calls the repository at `dir`, its folder or its git folder. */
const nameOf = (dir: string): string => path.basename(dir.replace(/[\\/]\.git$/i, ''))

interface Setting { scope: string; key: string; value: string }
/** From the owner's files, not a repository's. */
const own = (s: Setting): boolean => s.scope === 'global' || s.scope === 'system'
/** Every git setting that counts in `cwd`, or in the repository whose git folder is `gitDir`. Undefined without git, or without the folder. */
async function settingsAt(cwd: string, env: Env, gitDir?: string): Promise<Setting[] | undefined> {
  const name = nameOf(gitDir ?? cwd)
  let f: string[]
  try { f = (await git([...(gitDir ? [`--git-dir=${gitDir}`] : []), 'config', '--show-scope', '--null', '--list'], cwd, env)).split('\0') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new Error(`The git settings in ${name} could not be read, so nothing was run.`)
  }
  const all = Array.from({ length: f.length >> 1 }, (_, i): Setting => { const s = f[2 * i + 1]!, n = s.indexOf('\n'); return { scope: f[2 * i]!, key: n < 0 ? s : s.slice(0, n), value: n < 0 ? '' : s.slice(n + 1) } })
  const bad = all.find((s) => !own(s) && refused(s))
  if (bad) throw new Error(`The repository ${name} has the git setting ${bad.key.slice(0, 100)}, which cannot be switched off for an approved command, so nothing was run. Remove it there and ask again.`)
  return all
}

/**
 * Settings that an approved command does not take from a repository, and that no other value can replace: one read from a file that can change on the way, a program where git goes by the first value it reads,
 * where git's mail commands connect, how a sign-in helper works, and a name that is not text.
 */
const refused = ({ key, value }: Setting): boolean => (key === 'core.worktree' ? value : key).includes('\uFFFD') || /^(?:include(?:if\..+)?\.path|(?:imap|sendemail)\..+|credential\.(?!(?:.+\.)?(?:helper|username|usehttppath)$).+)$/s.test(key)
  || (/^remote\..+\.(?:receive|upload)pack$/s.test(key) && !/^git-(?:receive|upload)-pack$/.test(value))

/**
 * Connection settings that a repository does not choose where the owner's sign-in is used, with git's default for each: what git connects through and to, what proves who the server is, and what is sent along.
 * Empty certificates fail the connection; no value here loosens one.
 */
const CONNECTION: Record<string, string> = {
  proxy: '', proxyauthmethod: 'anyauth', proxysslcert: '', proxysslkey: '', proxysslcainfo: '', curloptresolve: '', followredirects: 'initial',
  sslverify: 'true', sslcainfo: '', sslcapath: '', sslbackend: '', sslversion: '', sslcipherlist: '', schannelcheckrevoke: 'true', schannelusesslcainfo: 'false',
  sslcert: '', sslkey: '', sslcerttype: '', sslkeytype: '', extraheader: '', cookiefile: '', savecookies: 'false', emptyauth: 'auto', delegation: 'none',
}
/** What takes the place of a setting that a repository made itself, where one is needed on top of execPairsOf: git's default, then what the owner set. */
function replaced({ key, value }: Setting, owner: Setting[]): [string, string][] {
  const last = key.slice(key.lastIndexOf('.') + 1), owners = (k: string) => owner.filter((s) => s.key === k).map((s): [string, string] => [key, s.value])
  if (key.startsWith('alias.')) return [[key, '']]
  if (/^submodule\..*\.update$/s.test(key) && value.startsWith('!')) return [[key, 'checkout']]
  if (/^(?:http\.|remote\..+\.proxy)/s.test(key) && Object.hasOwn(CONNECTION, last)) { const o = owners(key); return [[key, CONNECTION[last]!], ...(o.length || last !== 'proxy' ? o : owners('http.proxy'))] }
  if (key === 'ssh.variant') return [[key, 'auto'], ...owners(key)]
  if (key === 'interactive.difffilter') return [[key, 'cat'], ...owners(key)]
  return /^(?:(?:browser|difftool|man|mergetool)\..+\.path|instaweb\..+|lfs\.(?:.+\.)?(?:path|standalonetransferagent)|svn\.authorsprog)$/s.test(key) ? [[key, ''], ...owners(key)] : [] // the other programs that git's documentation and Git LFS list
}

/** Each folder's git settings are read before the command starts, so it may not name any number of them. */
const FOLDERS_MAX = 40
/** Where a command works: `cwd` and each folder in the home that it names. */
function foldersOf(home: string, cwd: string, steps: string[][]): string[] {
  const at = [cwd]
  for (const words of steps) for (const word of words) for (const v of pathValues(word)) for (const from of [...at]) {
    const p = path.resolve(from, v)
    let dir: string
    try { if (!fs.statSync(p).isDirectory()) continue; dir = resolveIn(home, p) } catch { continue }
    if (!at.includes(dir) && at.push(dir) > FOLDERS_MAX) throw new Error('That command names too many folders to check, so nothing was run.')
  }
  return at
}

/** What the repositories that git can come to from the folders `at` set, those inside another one too. */
async function repositorySettings(home: string, at: string[], env: Env): Promise<Setting[][]> {
  const search = repositorySearch(home), all: Setting[][] = [], from = at.map((d) => topOf(home, d))
  while (from.length) {
    const repos = await search(from.shift()!)
    for (let i = 0; i < repos.length; i += 8) await Promise.all(repos.slice(i, i + 8).map(async (dir) => {
      const settings = (await settingsAt(home, env, dir) ?? []).filter((s) => !own(s)), tree = settings.filter((s) => s.key === 'core.worktree').at(-1)?.value
      all.push(settings)
      if (!tree) return
      const to = await fs.promises.realpath(path.isAbsolute(tree) ? tree : `${dir}/${tree}`).catch((e: NodeJS.ErrnoException) => {
        if (!['ENOENT', 'ENOTDIR'].includes(e.code ?? '')) throw new Error(`The folder that the repository ${nameOf(dir)} works in could not be checked, so nothing was run.`)
      })
      if (!to) return // git goes nowhere either
      try { from.push(resolveIn(home, to)) } catch { throw new Error(`The repository ${nameOf(dir)} works in a folder outside the Bot's computer, so nothing was run.`) }
    }))
  }
  return all
}

type Ask = (dir: string, ...args: string[]) => Promise<string[] | undefined>
/** The remotes that a push, fetch or pull without a name goes to from `dir`: the one that git says, or each it could be while there is no branch to ask for. */
async function unnamed(dir: string, push: boolean, settings: Setting[], ask: Ask): Promise<string[]> {
  const remotes = [...new Set(settings.flatMap((s) => /^remote\.(.+)\.[^.]+$/s.exec(s.key)?.[1] ?? []))], head = (await ask(dir, 'symbolic-ref', '-q', 'HEAD'))?.[0]
  const said = head && (await ask(dir, 'for-each-ref', `--format=%(refname) %(${push ? 'push' : 'upstream'}:remotename)`, head))?.find((l) => l.startsWith(`${head} `))
  if (!said) return [...new Set(['origin', ...remotes, ...settings.filter((s) => /^(?:branch\..+\.(?:remote|pushremote)|remote\.pushdefault)$/s.test(s.key)).map((s) => s.value)])]
  return said.length > head.length + 1 ? [said.slice(head.length + 1)] : remotes.length === 1 ? remotes : ['origin'] // the only one: newer versions of git
}

/** An address git takes for a folder on this computer, not `https://...` or `host:path`. */
const isFolder = (url: string): boolean => /^file:\/\//i.test(url) || !/^[^/]*:/.test(url) || /^[a-z]:[\\/]/i.test(url)
/** Settings that send git to a remote by another way than its name. */
const DETOUR = /^(?:remotes\..+|remote\..+\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/s
/**
 * May a command use repositories on this computer (`true`), and if not, why, when there is something to say? Git itself is asked where each push, fetch and pull goes, with the settings the command gets.
 * It may when it is clear that every one goes to a web or ssh address, or to a folder in `sources` under that very name: a push also runs the hooks of the repository it goes to.
 */
async function foldersAllowed(home: string, trips: Trip[] | undefined, env: Env, sources: string[], theirs: Setting[]): Promise<true | string> {
  if (!trips) return 'Tabs cannot tell where this command goes. Ask for the push in a command of its own: git push <remote> <branch>.'
  const detour = trips.length ? theirs.find((s) => DETOUR.test(s.key)) : undefined
  if (detour) return `Tabs cannot tell where it goes, because a repository has the git setting ${detour.key.slice(0, 100)}.`
  const allowed = sources.flatMap((s) => [path.resolve(s), real(s)]).flatMap((s) => [s, path.join(s, '.git')])
  const ask: Ask = (dir, ...args) => git(args, dir, env).then((s) => s.split('\n').filter(Boolean), () => undefined)
  let folder = false
  for (const { push, to, from } of trips) for (const f of from) {
    let dir: string
    try { dir = resolveIn(home, f) } catch { return 'It starts outside the Bot\'s computer.' }
    if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() || !await ask(dir, 'rev-parse', '--git-dir')) continue // no push can start here
    const settings = await settingsAt(dir, env) ?? []
    for (const name of to !== undefined ? [to] : await unnamed(dir, push, settings, ask)) {
      let urls = await ask(dir, 'remote', 'get-url', ...(push ? ['--push'] : []), '--all', '--', name)
      if (!urls) { // not a remote of this repository, so an address: what git makes of it, unless a push could make something else of it
        if (to === undefined && name === 'origin' && !settings.some((s) => s.key === 'remote.origin.url')) continue // only git's default, and not there
        if (!push || !settings.some((s) => /^url\..*\.pushinsteadof$/s.test(s.key) || s.key === `remote.${name}.pushurl`)) urls = await ask(dir, 'ls-remote', '--get-url', '--', name)
      }
      if (!urls?.length) return 'Git could not say where it goes.'
      for (const url of urls.filter(isFolder)) {
        const plain = /^file:\/\/[^%]*$/.test(url) ? url.slice(7) : url
        if (!allowed.includes(plain.replace(/(?<=.)\/$/, ''))) return `Here it can go to the folder ${url.slice(0, 150)}.`
        folder = true
      }
    }
  }
  return folder || ''
}

/** Git reads settings from the environment last, so these win. */
const asEnv = (pairs: [string, string][]): Env => ({ GIT_CONFIG_COUNT: String(pairs.length), ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])) })
/** More settings than this do not fit into the environment of a process everywhere. */
const PAIRS_MAX = 256 * 1024

/**
 * What the environment of an approved command gets on top of `env`, and what is said after git's own message when it was kept from a folder. `sources`: the repositories on this computer that the owner allowed the Bot to clone.
 * Throws, so that nothing runs, when a repository it can come to cannot be checked.
 */
export async function approvedGit(env: Env, homeDir: string, cwd: string, command: string, sources: string[]): Promise<{ env: Env; note: (output: string) => string }> {
  const home = real(homeDir), start = real(cwd), steps = plainSteps(command), trips = tripsOf(steps, start)
  const base: Env = { GIT_CEILING_DIRECTORIES: path.dirname(home), GIT_PROXY_COMMAND: '' } // git looks for a repository in the home, not around it; core.gitProxy: the first one set counts, so it cannot be emptied as a setting
  const reads = { ...env, ...base }, at = foldersOf(home, start, steps ?? segments(command))
  const here: Setting[][] = []
  for (const d of at) here.push(await settingsAt(d, reads) ?? [])
  const owner = here[0]!.filter(own), each = [...here.map((h) => h.filter((s) => !own(s))), ...await repositorySettings(home, trips ? at : [...at, home], reads)] // a command that is not plain can go anywhere in the home
  const theirs = each.flat(), off = new Map<string, [string, string][]>()
  for (const settings of each) for (const [k, v] of execPairsOf(settings.map((s) => `${s.scope}\0${s.key}\0`).join(''))) off.set(k, [[k, v]])
  for (const s of theirs) { const r = replaced(s, owner); if (r.length) off.set(s.key, r) }
  const pairs: [string, string][] = [...[...off.values()].flat(), ...HARDEN.fixed.filter(([, v]) => v), ['push.recurseSubmodules', 'no'], // the empty ones only matter where a repository sets them
    // An empty helper clears the list, and the owner's own helpers follow, those for one site too (what `gh auth setup-git` writes).
    ['core.sshCommand', owner.filter((s) => s.key === 'core.sshcommand').at(-1)?.value || 'ssh'], ['credential.helper', ''], ...owner.filter((s) => /^credential\.(.+\.)?helper$/s.test(s.key)).map((s): [string, string] => [s.key, s.value])]
  if (pairs.reduce((n, [k, v]) => n + k.length + v.length, 0) > PAIRS_MAX) throw new Error('The Bot\'s repositories have too many git settings to switch off, so nothing was run.')
  const folders = await foldersAllowed(home, trips, { ...reads, ...asEnv(pairs) }, sources, theirs)
  if (folders === true) pairs.push(['fetch.recurseSubmodules', 'false'], ['submodule.recurse', 'false']) // the addresses of submodules were not asked for
  return {
    env: { ...base, ...asEnv(pairs), GIT_ALLOW_PROTOCOL: `http:https:ssh:git${folders === true ? ':file' : ''}` },
    note: (output) => (/transport 'file' not allowed/.test(output) ? `\nAn approved push goes to a web or ssh address, or to a repository on this computer that the owner allowed as a clone source, not to a folder on the Bot's computer. A fetch, a pull and a clone follow the same rule. ${folders === true ? '' : folders}`.trimEnd() + '\n' : ''),
  }
}
