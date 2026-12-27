import { execFile, execFileSync } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'
import { childEnv } from './childenv.js'

/**
 * The environment every git call the server makes itself runs with, in a folder a worker or a stranger wrote: nothing that repo's config names may start a program here. Core's job supervisor
 * (jobs.ts) and the plugins that run git share this one list; which git commands may run at all is each caller's own rule.
 */

export class GitRefused extends Error {}
const configList = promisify(execFile) // its own exec, not a caller's test seam: a test that counts git spawns must not see the config read

/** The empty tree: as the attribute source it makes git read no .gitattributes at all, so no clean/smudge filter or textconv named there runs while a snapshot is taken (checkpoint.ts). */
export const NO_ATTRS = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/**
 * The one list of config every server-side git call is given, as env config (or `-c`), so the allowlisted argv is unchanged and a repo's own `.git/config` cannot win: nothing it names may run a program
 * or redirect a transfer on the server, outside the worker's sandbox. `fixed` values are ours; `owner` keys keep what the owner's own system and global git config says (their ssh command, askpass, credential helpers), else the default.
 * Not listed because git ignores them from a repo's config (protected configuration only): `safe.directory`, `uploadpack.packObjectsHook`. External diff programs and textconv are switched off per call in `argvOf`; filter and merge drivers
 * are named in a repo's own config, which `GIT_ATTR_SOURCE` (set on every call here, and on og's reads) keeps from being consulted wherever git writes files for us.
 */
export const HARDEN = {
  fixed: [['core.fsmonitor', 'false'], ['core.hooksPath', '/dev/null'], ['core.pager', 'cat'], ['core.editor', 'true'], ['sequence.editor', 'true'], ['core.alternateRefsCommand', ''], ['protocol.ext.allow', 'never'], ['remote.origin.uploadpack', 'git-upload-pack'], ['remote.origin.receivepack', 'git-receive-pack'],
    // signing runs gpg / ssh-keygen / a program the config names: off, and every program pinned to its plain name
    ['commit.gpgsign', 'false'], ['tag.gpgSign', 'false'], ['tag.forceSignAnnotated', 'false'], ['push.gpgSign', 'false'], ['log.showSignature', 'false'], ['merge.verifySignatures', 'false'],
    ['gpg.format', 'openpgp'], ['gpg.program', 'gpg'], ['gpg.openpgp.program', 'gpg'], ['gpg.x509.program', 'gpgsm'], ['gpg.ssh.program', 'ssh-keygen'], ['gpg.ssh.defaultKeyCommand', ''],
    ['gc.auto', '0'], ['maintenance.auto', 'false'], ['diff.external', ''], ['diff.tool', ''], ['merge.tool', '']] as [string, string][],
  owner: [['core.sshCommand', 'ssh'], ['core.gitProxy', ''], ['core.askPass', '']] as [string, string][],
  /** Credential helpers: the list is cleared, then the owner's own (system and global) ones are put back in order. */
  helper: 'credential.helper',
}
/** Keys a caller or the inherited environment may never set (git only honours them from protected config, but a `*` here would trust any folder). */
const NEVER = /^safe\.directory$/i
const PINNED = ['core.sshcommand', 'core.gitproxy', 'core.askpass', 'credential.helper']
let ownerCfg: Map<string, string[]> | undefined
/** What the owner's system and global git config sets for the pinned keys. Read once; a repo's config is never consulted (the call runs in a folder that is no repo). */
function ownerConfig(): Map<string, string[]> {
  if (ownerCfg) return ownerCfg
  const m = (ownerCfg = new Map<string, string[]>())
  try {
    const out = String(execFileSync('git', ['config', '--show-scope', '--get-regexp', `^(${PINNED.map((k) => k.replace('.', '\\.')).join('|')})$`], { cwd: os.tmpdir(), timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }))
    for (const line of out.split('\n')) { const x = /^(system|global)\t(\S+)(?: (.*))?$/.exec(line); if (x) m.set(x[2]!.toLowerCase(), [...(m.get(x[2]!.toLowerCase()) ?? []), x[3] ?? '']) }
  } catch { /* no git config, or no git: the defaults stand */ }
  return m
}
/** Test seam: forget what was read from the owner's config. */
export const resetOwnerConfig = (): void => { ownerCfg = undefined }
/** The hardening pairs, in order: the later one wins, and each key is cleared before the owner's values come back. `remote` is for git on another computer, where this machine's config means nothing. */
export function hardenPairs(remote = false): [string, string][] {
  if (remote) return HARDEN.fixed
  const o = ownerConfig()
  return [...HARDEN.fixed, ...HARDEN.owner.map(([k, d]) => [k, o.get(k.toLowerCase())?.at(-1) ?? d] as [string, string]), [HARDEN.helper, ''], ...(o.get(HARDEN.helper)?.filter(Boolean).map((v) => [HARDEN.helper, v] as [string, string]) ?? [])]
}
/**
 * What a REPO's own config (local, worktree, command; anything not the owner's global or system file) names as a program, for the keys whose NAME is not known ahead (filter.<driver>.clean, diff.<driver>.textconv,
 * merge.<driver>.driver, difftool/mergetool.<tool>.cmd, credential.<url>.helper, remote.<name>.uploadpack, pager.<cmd>, trailer.<k>.command, and so on). The rule is by the last word of the key, so a new spelling of a
 * name needs no new code; each is passed as env config (`GIT_CONFIG_KEY_n`), never `-c`, because `-c` splits at the first `=` and a driver called `a=b` would slip through. Fail closed: if the listing cannot be read
 * or its shape is odd, the call is refused. The owner's own global and system values stay (git lfs); a repo that overrides one of them gets it emptied.
 */
const EXEC_VAR = /^(clean|smudge|process|driver|command|cmd|textconv|program|helper|editor|pager|sshcommand|gitproxy|askpass|fsmonitor|hookspath|uploadpack|receivepack|vcs|external|tool|guitool|defaultkeycommand|alternaterefscommand|gpgsign|required|auto|signingkey)$/
const OWN_DEFAULT: Record<string, string> = { uploadpack: 'git-upload-pack', receivepack: 'git-receive-pack', gpgsign: 'false', required: 'false', auto: '0' }
const PIN_FIRST = /^(core\.(sshcommand|gitproxy|askpass)|credential\.helper)$/i // these are re-set from the owner's own config afterwards
const LIST_ARGS = ['config', '--show-scope', '--null', '--name-only', '--list']
const listOpts = (cwd: string) => ({ cwd, timeout: 10_000, maxBuffer: 4 * 1024 * 1024, env: { ...childEnv(), GIT_TERMINAL_PROMPT: '0' } as NodeJS.ProcessEnv })
const refuse = (e: unknown): never => { throw e instanceof GitRefused ? e : new GitRefused(`git config could not be read: ${(e as Error).message}`.slice(0, 200)) }
/** What `repoExecPairs` makes of a listing (scope, key, scope, key, ...), for a caller that has read the settings already. */
export function execPairsOf(out: string, hooks = false): [string, string][] {
  const f = out.split('\0')
  if (f.pop() !== '' || f.length % 2) throw new GitRefused('git config listing has an unexpected shape')
  const r = new Map<string, string>()
  for (let i = 0; i < f.length; i += 2) {
    const [scope, key] = [f[i]!, f[i + 1]!]
    if (scope === 'global' || scope === 'system' || NEVER.test(key) || PIN_FIRST.test(key) || (hooks && /^core\.hookspath$/i.test(key))) continue // hooks: the owner opted in to this repo's own hook folder
    const v = key.slice(key.lastIndexOf('.') + 1).toLowerCase(), sec = key.slice(0, key.indexOf('.')).toLowerCase()
    if (EXEC_VAR.test(v) || sec === 'pager') r.set(key, OWN_DEFAULT[v] ?? '')
  }
  if (r.size > 400) throw new GitRefused('too many program settings in the repo config')
  return [...r]
}
export async function repoExecPairs(cwd: string, hooks = false): Promise<[string, string][]> {
  let out: string
  try { out = String((await configList('git', LIST_ARGS, listOpts(cwd))).stdout) } catch (e) { return refuse(e) }
  return execPairsOf(out, hooks)
}
/** `repoExecPairs` for the one caller that cannot be async (the evidence line). */
export function repoExecPairsSync(cwd: string, hooks = false): [string, string][] {
  let out: string
  try { out = String(execFileSync('git', LIST_ARGS, { ...listOpts(cwd), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) } catch (e) { return refuse(e) }
  return execPairsOf(out, hooks)
}
/** The environment for any git READ in a folder a worker wrote into (status, log, check-ignore): the repo's own program settings emptied, no attribute source (so no clean/smudge filter is named), no optional locks. */
export const readEnv = (pairs: [string, string][]): NodeJS.ProcessEnv => safeEnv({ GIT_ATTR_SOURCE: NO_ATTRS, GIT_OPTIONAL_LOCKS: '0' }, { repo: pairs })
export const safeEnv = (extra?: Record<string, string>, o: { repo?: [string, string][]; hooks?: boolean } = {}): NodeJS.ProcessEnv => {
  const e: Record<string, string | undefined> = { ...childEnv(), ...extra, GIT_TERMINAL_PROMPT: '0' }
  // Config pairs, in this order (a later one wins): the inherited ones, then the caller's (core.excludesFile for undo, commit.gpgsign for a checkpoint commit), then ours, so nothing earlier can switch a safety setting back on.
  const pairs = (src: Record<string, string | undefined>): [string, string][] => Array.from({ length: Math.min(Number(src.GIT_CONFIG_COUNT) || 0, 50) }, (_, i) => [src[`GIT_CONFIG_KEY_${i}`], src[`GIT_CONFIG_VALUE_${i}`]] as [string | undefined, string | undefined]).filter((p): p is [string, string] => !!p[0] && p[1] !== undefined && !NEVER.test(p[0]))
  const all = [...pairs(childEnv()), ...pairs(extra ?? {}), ...(o.repo ?? []), ...hardenPairs().filter(([k]) => !(o.hooks && k === 'core.hooksPath'))]
  for (const k of Object.keys(e)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete e[k]
  delete e.GIT_EXTERNAL_DIFF
  delete e.GIT_PROXY_COMMAND // it overrides core.gitProxy
  e.GIT_CONFIG_COUNT = String(all.length)
  all.forEach(([k, v], i) => { e[`GIT_CONFIG_KEY_${i}`] = k; e[`GIT_CONFIG_VALUE_${i}`] = v })
  return e as NodeJS.ProcessEnv
}
/** For a plain `git` spawn outside this wrapper (runner.ts evidenceOf, clones, a remote computer's git): the same HARDEN list as `-c` arguments. */
export const noExec = (remote = false): string[] => hardenPairs(remote).flatMap(([k, v]) => ['-c', `${k}=${v}`])
