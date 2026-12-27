import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { CodeDiffFile } from '@boathouse/protocol'
import { errMsg } from '../../util.js'
import { SECRET } from './secretpaths.js'
import { childEnv } from './term.js'
import { secretReason } from './worktreefiles.js'

export class GitRefused extends Error {}
/** Test seam: assert nothing was spawned for a refused form. */
const configList = promisify(execFile) // not env.execFile: a test that stubs that seam to count git spawns must not see the config read
export const env = { execFile: promisify(execFile) as (file: string, args: string[], o: { cwd: string; timeout: number; maxBuffer: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal }) => Promise<{ stdout: string | Buffer }> }

export const WORKTREE_NAME = /^[\w.-]{1,64}$/
/** A task branch: WORKTREE_NAME segments, optionally under a prefix (`boathouse/x`). */
export const BRANCH_NAME = /^(?![.-])[\w.-]+(\/(?!\.)[\w.-]+)*$/
/** The lock reason names the session, so `git worktree list` tells a person whose folder it is. */
const LOCK_REASON = /^Tabs session [\w-]{1,64}$/
const branchArg = (a: string) => a.length <= 120 && BRANCH_NAME.test(a)
const REF = /^(?!-)[\w./-]+$/
type Pat = string | ((a: string) => boolean)
const ref: Pat = (a) => REF.test(a)
/** Diff view options: ignore whitespace, or N lines of context. */
const flagArg: Pat = (a) => a === '-w' || /^-U\d{1,4}$/.test(a)
const pathArg: Pat = (a) => !!a && !a.startsWith('-') && !a.includes('\0')
/** The only git invocations the plugin can make; anything else throws before spawning. */
const SHAPES: Pat[][] = [
  ['status', '--porcelain'],
  ['rev-parse', '--abbrev-ref', 'HEAD'], ['rev-parse', '--git-common-dir'], ['rev-parse', '--show-toplevel'], ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], ['rev-parse', 'HEAD'], ['rev-parse', '--git-path', 'index'],
  ['merge-base', ref, 'HEAD', '--'],
  ['worktree', 'list', '--porcelain'],
  ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], ['switch', branchArg], ['switch', '-c', branchArg], ['switch', '-c', branchArg, ref], ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/'], ['merge', '--ff-only', ref], // the details panel's branch picker (never --force or --discard-changes: git refuses a switch that would lose work)
  ['worktree', 'remove', pathArg], ['branch', '-d', branchArg], // no --force / -D: only clean, merged leftovers go
  ['worktree', 'add', '-b', branchArg, pathArg, ref],
  // fast checkout (fastcheckout.ts): an empty worktree the cache's copied files are then adopted into, and the full checkout it falls back to; both only inside the folder just made
  ['worktree', 'add', '--no-checkout', '-b', branchArg, pathArg, ref], ['reset', '-q'], ['reset', '-q', '--hard'],
  // worktree setup (wtsetup.ts): submodules (opt out per repo), and whether the folder is tracked at all (a project nested in an uncommitted parent repo is refused)
  ['submodule', 'update', '--init', '--recursive'], ['submodule', 'update', '--init'], ['ls-files', '--', '.'], ['ls-files', '--others', '--exclude-standard', '--', '.'],
  // Session worktrees are locked so a plain `git worktree remove` or prune from outside the app cannot take them. Only the app's own cleanup unlocks (removeWorktree), and resume recreates a missing folder from its branch (wtsafe.ts). No --force anywhere.
  ['worktree', 'lock', '--reason', (a) => LOCK_REASON.test(a), pathArg], ['worktree', 'unlock', pathArg], ['worktree', 'add', pathArg, branchArg], ['worktree', 'prune'],
  // continue on another computer (movecode.ts): the unpushed commits as a bundle, the uncommitted edits as a binary patch, and the same two taken in on the other side; a clone only for a validated https/ssh address
  ['bundle', 'create', pathArg, 'HEAD', '--not', '--remotes'], ['fetch', '--no-tags', pathArg, (a) => /^HEAD:refs\/tabs-handoff\/[\w-]{1,64}$/.test(a)], ['cat-file', '-e', ref],
  ['diff', '--binary', '--no-ext-diff', '--no-textconv', 'HEAD', '--'], ['apply', '--binary', '--whitespace=nowarn', pathArg],
  ['clone', '--', (a) => /^(https:\/\/[\w.-]+(:\d+)?\/[\w./~-]+|ssh:\/\/[\w.@-]+(:\d+)?\/[\w./~-]+|[\w.-]+@[\w.-]+:[\w./~-]+)$/.test(a), pathArg],
  ['check-ref-format', (a) => /^refs\/heads\/[\w./-]{1,130}$/.test(a)],
  ['branch', '--list', '-r', (a) => /^(?!-)[\w./*-]+$/.test(a)],
  // Checking out a pull request (prcheckout.ts): a fork's head remote, and a new branch on the fetched head (a remote-tracking start point sets the upstream).
  ['remote', 'add', (a) => /^(?!-)[\w.-]{1,40}$/.test(a), (a) => /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/.test(a)], ['switch', '-c', branchArg, ref],
  ['fetch', (a) => /^(?!-)[\w.-]+$/.test(a)], ['fetch', (a) => /^(?!-)[\w.-]+$/.test(a), (a) => /^(?!-)[\w./-]+$/.test(a)],
  // read-only facts for a finished task (phase.ts / facts.ts)
  ['remote', 'get-url', 'origin'], ['rev-parse', '-q', '--verify', ref], ['rev-list', '--count', ref, '--'], ['rev-list', '--left-right', '--count', ref, '--'], ['merge-base', '--is-ancestor', ref, ref, '--'],
  ['diff', '--numstat', '--no-renames', ref, '--'],
  ['diff', '--name-status', '--no-renames', '-z', ref, '--'],
  ['diff', '--numstat', '-z', '-M', ref, '--'], ['diff', '--name-status', '-z', '-M', ref, '--'], // the result's per-file status: A, M, D, R (facts.ts)
  ['diff', ref, '--', pathArg], ['diff', '--no-index', '--', '/dev/null', pathArg],
  ['diff', '--no-ext-diff', '--no-textconv', ref, '--', pathArg], // one file's patch with no configured diff driver or textconv program (the review guide)
  ['diff', '--no-ext-diff', '--no-textconv', '-U99999', ref, '--', pathArg], // the whole file in one patch: the review guide compares package.json scripts before and after
  // the Diff view's options (diffFiles) and its base picker (refsOf)
  ['diff', flagArg, ref, '--', pathArg], ['diff', flagArg, flagArg, ref, '--', pathArg], ['diff', flagArg, '--no-index', '--', '/dev/null', pathArg], ['diff', flagArg, flagArg, '--no-index', '--', '/dev/null', pathArg],
  ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'],
  ['ls-files', '--others', '--exclude-standard', '-z'],
  ['ls-files', '-o', '-i', '--exclude-standard', '-z'], // files .gitignore hides that a `!` line in `.ignore` may bring back (searchindex.ts)
  // Content search fallback (filesearch.ts): the files that contain a fixed string, read-only. Fixed flags only: `-F` plus `i` and/or `w`, never -O / --open-files-in-pager, --textconv or an external diff (the pattern rides after -e, so it cannot be an option).
  ['grep', '--untracked', '--no-color', '-I', '-l', '-z', (a) => /^-F(?:i|w|iw)?$/.test(a), '-e', (a) => a.length > 0 && a.length <= 500 && !a.includes('\0'), '--'],
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], // the @file picker: tracked and new files, never ignored ones (attach.ts)
  // diff v2: a range between two refs (checkpoints or commits), the commits list, and the hidden checkpoint refs (checkpoint.ts)
  ['diff', '--name-status', '--no-renames', '-z', ref, ref, '--'], ['diff', ref, ref, '--', pathArg], ['diff', '-w', ref, ref, '--', pathArg],
  ['reflog', 'show', '--format=%H %gs', '-n', '200', 'HEAD'], // what a pull, merge or rebase brought in during a turn (checkpoint.ts)
  ['log', '--format=%H%x1f%aI%x1f%s', '--max-count=100', ref], ['rev-list', '--parents', '-n', '1', ref],
  ['for-each-ref', '--format=%(refname)%09%(objectname)%09%(creatordate:unix)%09%(contents:subject)', (a) => CKPT_PREFIX.test(a)],
  ['update-ref', (a) => CKPT_REF.test(a), ref], ['update-ref', '-d', (a) => CKPT_REF.test(a)],
  ['commit-tree', ref, '-m', (a) => /^[\w .:-]{1,200}$/.test(a)],
  // undo planning: modes and full shas per path, what is staged, whether a path is ignored, a blob, and the index entries reset for the paths an undo restores
  ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', ref, ref], ['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '-z'],
  ['ls-files', '-o', '-i', '--exclude-from=.worktreeinclude', '-z'], // the ignored files the owner lists for new worktrees (wtinclude.ts)
  ['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z'], ['hash-object', '-w', '--', pathArg],
  ['check-ignore', '--no-index', '-q', '--', pathArg], ['cat-file', 'blob', ref], ['reset', '-q', ref, '--', pathArg],
]
/** `<n>-pre` is the state when turn n began (`<n>-prot` is a blob listing the untracked paths ignored or too big to snapshot then), `<n>-end` when it ended; `undo-<ms>` is the state just before an undo (the Redo target) and `undone-<ms>` the state just after; `bk-<ms>` is the backup a Redo takes before it writes. */
export const CKPT_REF = /^refs\/boathouse\/checkpoints\/[\w-]{1,64}\/(\d{1,6}-(pre|end|prot)|(undo|undone|bk|rw)-\d{10,15})$/
const CKPT_PREFIX = /^refs\/boathouse\/checkpoints\/[\w-]{1,64}\/$/
/** Index-writing git, allowed ONLY against a private temp index (GIT_INDEX_FILE): the owner's real index is never named. */
const INDEX_SHAPES: Pat[][] = [['read-tree', ref], ['add', '-u'], ['write-tree'], ['checkout-index', '-f', '--', pathArg]]
const isAddPaths = (a: string[]): boolean => a[0] === 'add' && a[1] === '--' && a.length > 2 && a.slice(2).every((x) => (pathArg as (a: string) => boolean)(x))
/** A sparse-checkout folder: repo-relative, no `..`, no leading dash, no glob characters (cone mode takes folders only). */
export const SPARSE_PATH = /^(?!-)(?!\/)(?!(?:.*\/)?\.\.(?:\/|$))[\w@+=,. -]+(?:\/[\w@+=,. -]+)*$/
const sparseSet = (a: string[]): boolean => a[0] === 'sparse-checkout' && a[1] === 'set' && a[2] === '--cone' && a.length > 3 && a.length <= 53 && a.slice(3).every((x) => x.length <= 200 && SPARSE_PATH.test(x))
const allowed = (args: string[]): boolean => sparseSet(args) || SHAPES.some((p) => p.length === args.length && p.every((x, i) => (typeof x === 'string' ? x === args[i] : x(args[i]!))))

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
function execPairsOf(out: string, hooks: boolean): [string, string][] {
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
/** Asked for on the command line, which beats any config: a diff must not start the program a repo names for external diffs or textconv, and a fetch must run the plain upload-pack (git reads a repo's own remote.<name>.uploadpack even over an env override). */
export const argvOf = (args: string[]): string[] => (args[0] === 'diff' ? ['diff', '--no-ext-diff', '--no-textconv', ...args.slice(1)] : args[0] === 'fetch' || args[0] === 'ls-remote' ? [args[0], '--upload-pack=git-upload-pack', ...args.slice(1)] : args)
let attrSource: Promise<boolean> | undefined
/** git 2.40+ reads GIT_ATTR_SOURCE; an older git ignores it, so snapshots would run worktree filters. Scratch sessions (whose protection includes it) refuse to start without. */
export const gitHasAttrSource = (): Promise<boolean> => (attrSource ??= env.execFile('git', ['--version'], { cwd: os.tmpdir(), timeout: 5000, maxBuffer: 4096 }).then((r) => { const m = /(\d+)\.(\d+)/.exec(String(r.stdout)); return !!m && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 40)) }, () => false))
/** The empty tree: as the attribute source it makes git read no .gitattributes at all, so no clean/smudge filter or textconv named there runs while a snapshot is taken (checkpoint.ts). */
export const NO_ATTRS = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
/** For a plain `git` spawn outside this wrapper (runner.ts evidenceOf, clones, a remote computer's git): the same HARDEN list as `-c` arguments. */
export const noExec = (remote = false): string[] => hardenPairs(remote).flatMap(([k, v]) => ['-c', `${k}=${v}`])
/** Allowlisted git (see spec). Throws GitRefused before spawning anything not in SHAPES; returns stdout. */
export async function git(cwd: string, args: string[], { timeout = 60_000, env: extra, maxBuffer = 8 * 1024 * 1024, literal, signal }: { timeout?: number; /** Abort the git child (a cancelled worktree setup). */ signal?: AbortSignal; /** The paths named after `--` are file names, never pathspec magic or globs (a worker's file can be called `:!x` or `c*`). Off by default: the checkpoint code names directories. */ literal?: boolean; env?: Record<string, string>; /** Raise only for a call whose output is a plain list (git's own ceiling is the memory it takes). */ maxBuffer?: number } = {}): Promise<string> {
  if (!allowed(args)) throw new GitRefused(`git ${args.join(' ')} is not allowed`.slice(0, 200))
  return String((await env.execFile('git', argvOf(args), { cwd, timeout, maxBuffer, ...(signal ? { signal } : {}), env: safeEnv({ ...extra, ...(literal ? { GIT_LITERAL_PATHSPECS: '1' } : {}), GIT_ATTR_SOURCE: NO_ATTRS }, { repo: await repoExecPairs(cwd) }) })).stdout)
}
/** `git(...)` for the index shapes, always with `indexFile` as GIT_INDEX_FILE (absolute path, never the repo's own). */
export async function gitIndexed(cwd: string, indexFile: string, args: string[], extra: Record<string, string> = {}, timeout = 60_000): Promise<string> {
  if (!path.isAbsolute(indexFile) || !(isAddPaths(args) || INDEX_SHAPES.some((p) => p.length === args.length && p.every((x, i) => (typeof x === 'string' ? x === args[i] : x(args[i]!)))))) throw new GitRefused(`git ${args.join(' ')} is not allowed`.slice(0, 200))
  return String((await env.execFile('git', argvOf(args), { cwd, timeout, maxBuffer: 8 * 1024 * 1024, env: safeEnv({ ...extra, GIT_ATTR_SOURCE: NO_ATTRS, GIT_INDEX_FILE: indexFile }, { repo: await repoExecPairs(cwd) }) })).stdout)
}

// ---- helpers (all through the allowlisted wrapper) ----
/** `git worktree list --porcelain` -> { path, branch?, head }[]. */
export async function worktrees(repoPath: string): Promise<{ path: string; branch?: string; head: string; locked?: boolean }[]> {
  const out: { path: string; branch?: string; head: string; locked?: boolean }[] = []
  for (const block of (await git(repoPath, ['worktree', 'list', '--porcelain'])).split('\n\n')) {
    const f = (k: string) => block.split('\n').find((l) => l.startsWith(`${k} `))?.slice(k.length + 1)
    const p = f('worktree')
    if (p) out.push({ path: p, head: f('HEAD') ?? '', ...(/^locked( |$)/m.test(block) ? { locked: true } : {}), ...(f('branch') ? { branch: f('branch')!.replace(/^refs\/heads\//, '') } : {}) })
  }
  return out
}

export interface WorktreeWhere { /** Labs fast checkout: this repo's cache folder (fastcheckout.ts). */ fast?: string; /** Abort the checkout (a cancelled setup). */ signal?: AbortSignal; root?: string; /** Absolute folder that holds the worktree directly (overrides root). */ dir?: string; /** The worktree folder's own name instead of the branch's last segment (a multi-repository task folder names each checkout after its repository). */ leaf?: string }
/** Where a repo's task worktrees go. Folder modes without a usable folder fall back to the repo default. */
export function worktreeParent(repo: { path: string; id: string; label: string; worktreeDir?: string }, c: { worktreeLocation?: string; worktreeFolder?: string }): string {
  const abs = (p?: string) => (p && path.isAbsolute(p) && !p.includes('\0') ? p : undefined)
  if (c.worktreeLocation === 'perRepo' && abs(repo.worktreeDir)) return abs(repo.worktreeDir)!
  const f = c.worktreeLocation === 'folder' ? abs(c.worktreeFolder) : undefined
  return f ? path.join(f, `${repo.label.replace(/[^\w.-]+/g, '-').slice(0, 40) || 'repo'}-${createHash('sha1').update(repo.id).digest('hex').slice(0, 10)}`) : path.join(repo.path, '.claude', 'worktrees')
}
/** A branch prefix git accepts, or an error message. Empty is fine. */
export async function checkPrefix(prefix: string): Promise<string | undefined> {
  if (!prefix) return undefined
  if (prefix.length > 40 || !/^[\w./-]+$/.test(prefix) || prefix.startsWith('-') || prefix.startsWith('refs/')) return 'Use letters, digits, dot, dash, underscore and slash only (40 characters at most)'
  try { await git(os.tmpdir(), ['check-ref-format', `refs/heads/${prefix}x`]); return undefined } catch { return 'Git does not accept that as the start of a branch name' }
}

/** New branch `name` (the directory is its last path segment) off `base`, in `where.dir` or `<repo>/<root>/worktrees` (`root` defaults to `.claude`). Fetches the base's remote first when base is `<remote>/<ref>`; a failed fetch (offline) uses the local ref. */
export async function addWorktree(repoPath: string, name: string, base: string, where: WorktreeWhere | string = {}, fetchFirst = true, lockFor?: string): Promise<{ path: string; branch: string }> {
  const w = typeof where === 'string' ? { root: where } : where
  const leaf = name.split('/').pop()!
  if (name.startsWith('refs/')) throw new Error('Branch name must not start with refs/')
  if (!BRANCH_NAME.test(name) || name.length > 120 || !WORKTREE_NAME.test(leaf) || leaf === '.' || leaf === '..') throw new Error('Branch name must be letters, digits, dot, dash or underscore (1-64 per part)')
  if (!w.dir && (w.root ?? '.claude') !== '.claude') throw new Error('worktree root must be .claude')
  const remote = base.includes('/') ? base.split('/')[0]! : undefined
  if (fetchFirst && remote && (await git(repoPath, ['branch', '--list', '-r', `${remote}/*`])).trim()) await git(repoPath, ['fetch', remote]).catch(() => {})
  if (w.leaf !== undefined && (!w.dir || !/^(?!-)[^/\0]{1,200}$/.test(w.leaf) || w.leaf === '.' || w.leaf === '..')) throw new Error('That folder name is not usable')
  const dir = path.join(w.dir ?? path.join(repoPath, w.root ?? '.claude', 'worktrees'), w.leaf ?? leaf)
  const fast = w.fast ? await import('./fastcheckout.js') : undefined // late: only the Labs switch loads it
  if (!(fast && (await fast.fastAdd(repoPath, name, dir, base, w.fast!, w.signal)))) {
    await git(repoPath, ['worktree', 'add', '-b', name, dir, base], { timeout: 600_000, ...(w.signal ? { signal: w.signal } : {}) })
    if (fast) await fast.seedCache(repoPath, dir, w.fast!)
  }
  if (lockFor) await lockWorktree(repoPath, dir, lockFor)
  await excludeToolState(repoPath)
  return { path: dir, branch: name }
}

/** Lock a session's worktree. Best effort: already locked is not an error, and a failed lock must not fail the session. */
export async function lockWorktree(repoPath: string, dir: string, sessionId: string): Promise<void> {
  await git(repoPath, ['worktree', 'lock', '--reason', `Tabs session ${sessionId}`, dir]).catch(() => {})
}
/** The app's own removal of a worktree: unlock, then a plain remove (never --force). When git refuses (dirty, ...), it is locked again and the error rethrown, so a kept folder stays protected. */
export async function removeWorktree(repoPath: string, dir: string, sessionId: string): Promise<void> {
  const layout = await layoutHooks.before?.(repoPath, dir) // a worktree layout's own `remove` command runs first; a failure keeps the folder
  await git(repoPath, ['worktree', 'unlock', dir]).catch(() => {}) // not locked is fine
  try { await git(repoPath, [...(layout && !fs.existsSync(dir) ? ['worktree', 'prune'] : ['worktree', 'remove', dir])]) } catch (e) { await lockWorktree(repoPath, dir, sessionId); throw e }
  if (layout) layoutHooks.after?.(dir)
}
/** Set once by the plugin (wtlayout.ts needs the owner's approvals): `before` returns true for a worktree a layout command made. */
export const layoutHooks: { before?(repoPath: string, dir: string): Promise<boolean>; after?(dir: string): void } = {}

/** Per-tool state folders that are never project files (the owner's MCP servers drop them into every worktree): kept out of `git status` and so out of /commit. */
export const TOOL_STATE_EXCLUDES = ['.serena/']
/** Adds them to the repo's `info/exclude` (shared by its worktrees; the tracked .gitignore is never touched). Idempotent, best effort. */
export async function excludeToolState(repoPath: string): Promise<void> {
  try {
    const common = path.resolve(repoPath, (await git(repoPath, ['rev-parse', '--git-common-dir'])).trim())
    const f = path.join(common, 'info', 'exclude')
    const have = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
    const add = TOOL_STATE_EXCLUDES.filter((x) => !have.split('\n').includes(x))
    if (!add.length) return
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.appendFileSync(f, `${have && !have.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`)
  } catch { /* the worktree still works; it just shows the folder as untracked */ }
}

export const isClean = async (cwd: string): Promise<boolean> => !(await git(cwd, ['status', '--porcelain'])).trim()
/** Current branch name, or 'HEAD' when detached. */
export const branchOf = async (cwd: string): Promise<string> => (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
export const mergeBase = async (cwd: string, base: string): Promise<string> => (await git(cwd, ['merge-base', base, 'HEAD', '--'])).trim()

/** Runs git in one folder and returns stdout. A folder on another computer passes its own (remotefiles.ts); a string is the server's disk. */
export type GitRun = (args: string[]) => Promise<string>
const runner = (cwd: string | GitRun): GitRun => (typeof cwd === 'string' ? (a) => git(cwd, a) : cwd)
const PATCH_MAX = 200 * 1024
/** A patch cut at the cap ends on a whole line, never mid-line (a half line reads as a change that is not there). */
export function cutAtLine(patch: string, max: number): string { const head = patch.slice(0, max), nl = head.lastIndexOf('\n'); return nl > 0 ? head.slice(0, nl + 1) : head }
/** +/- lines of a whole patch, counted before the cut so a cut file's totals are still true. */
export function countLines(patch: string): { add: number; del: number } {
  let add = 0, del = 0
  for (const l of patch.split('\n')) { if (l.startsWith('+') && !l.startsWith('+++')) add++; else if (l.startsWith('-') && !l.startsWith('---')) del++ }
  return { add, del }
}
type Entry = { path: string; status: CodeDiffFile['status'] }
/** Each entry with its capped patch; a failing file is marked, not fatal. `patchOf` throws like git does (--no-index exits 1 when the files differ). */
async function withPatches(files: Entry[], patchOf: (f: Entry) => Promise<string>, max = PATCH_MAX): Promise<CodeDiffFile[]> {
  const out: CodeDiffFile[] = []
  for (const f of files) {
    let patch: string
    try {
      patch = await patchOf(f)
    } catch (e) {
      const x = e as { code?: unknown; stdout?: unknown }
      if (f.status !== '?' || x.code !== 1) { out.push({ ...f, error: errMsg(e).slice(0, 200) }); continue }
      patch = String(x.stdout ?? '')
    }
    out.push(/^Binary files .* differ$/m.test(patch) ? { ...f, binary: true } : patch.length > max ? { ...f, patch: cutAtLine(patch, max), cut: true, ...countLines(patch) } : { ...f, patch })
  }
  return out
}
const parseNames = (raw: string): Entry[] => {
  const ns = raw.split('\0'), files: Entry[] = []
  for (let i = 0; i + 1 < ns.length; i += 2) files.push({ status: ns[i] === 'A' || ns[i] === 'D' ? (ns[i] as 'A' | 'D') : 'M', path: ns[i + 1]! })
  return files
}
/** What the viewer asks for: `worktree` = only uncommitted work (HEAD to the folder), otherwise merge-base to the folder; `ignoreWs` = `-w`; `context` = `-U<n>` lines around each change. */
export interface DiffOpts { scope?: 'branch' | 'worktree'; ignoreWs?: boolean; context?: number; /** Only this file, with its patch read in full up to FULL_MAX: the viewer's "Load the full patch" for a file cut at 200 KB. */ only?: string }
export const FULL_MAX = 8 * 1024 * 1024
/** A path whose contents never leave the machine as a diff: the Files viewer's own secret rules (the same ones the model-bound diff and the file picker use), for the name and for a rename's old name. */
export const isSecretDiffPath = (p: string): boolean => { const n = p.normalize('NFKC').replace(/\\/g, '/'); return SECRET.test(n) || secretReason(n) !== undefined }
/** The entries a diff may show: secrets never, and with `only`, just that file. Every diff the viewer, a phone or a model can ask for goes through here. */
const pick = (files: Entry[], only?: string) => files.filter((f) => !isSecretDiffPath(f.path) && (only === undefined || f.path === only))
/** A ref a viewer may name: the same charset git() allows, no leading dash, so it can never read as a git option. */
export const REF_OK = /^(?!-)[\w./-]{1,200}$/
/** Local and remote branch names (newest first), for the Diff view's base picker. */
export async function refsOf(cwd: string | GitRun): Promise<string[]> {
  const out = await runner(cwd)(['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'])
  return out.split('\n').filter((r) => r && !r.endsWith('/HEAD') && REF_OK.test(r)).slice(0, 300)
}
/** Changed files since the merge-base with `base` (committed or not), plus untracked files, each with a capped patch. */
export async function diffFiles(cwd: string | GitRun, base: string, o: DiffOpts = {}): Promise<CodeDiffFile[]> {
  const g = runner(cwd)
  const from = o.scope === 'worktree' ? 'HEAD' : (await g(['merge-base', base, 'HEAD', '--'])).trim()
  const flags = [...(o.ignoreWs ? ['-w'] : []), ...(o.context !== undefined ? [`-U${Math.max(0, Math.min(1000, Math.trunc(o.context)))}`] : [])]
  const files = parseNames(await g(['diff', '--name-status', '--no-renames', '-z', from, '--']))
  for (const e of (await g(['ls-files', '--others', '--exclude-standard', '-z'])).split('\0')) if (e) files.push({ status: '?', path: e })
  return withPatches(pick(files, o.only), (f) => (f.status === '?' ? g(['diff', ...flags, '--no-index', '--', '/dev/null', f.path]) : g(['diff', ...flags, from, '--', f.path])), o.only === undefined ? PATCH_MAX : FULL_MAX)
}
/** Files that differ between two refs (checkpoints or commits), each with a capped patch. */
export async function diffRange(cwd: string | GitRun, from: string, to: string, only?: string, o: { ignoreWs?: boolean } = {}): Promise<CodeDiffFile[]> {
  const g = runner(cwd)
  const files = await withPatches(pick(parseNames(await g(['diff', '--name-status', '--no-renames', '-z', from, to, '--'])), only), (f) => g(['diff', ...(o.ignoreWs ? ['-w'] : []), from, to, '--', f.path]), only === undefined ? PATCH_MAX : FULL_MAX)
  return o.ignoreWs ? files.filter((f) => f.status !== 'M' || f.patch !== '') : files // a file that differs only in whitespace has nothing left to show
}
export interface CommitRow { sha: string; at: string; subject: string }
/** Commits on the branch since the merge-base with `base`, newest first (at most 100). */
export async function commitsSince(cwd: string | GitRun, base: string): Promise<CommitRow[]> {
  const g = runner(cwd)
  const mb = (await g(['merge-base', base, 'HEAD', '--'])).trim()
  return (await g(['log', '--format=%H%x1f%aI%x1f%s', '--max-count=100', `${mb}..HEAD`])).split('\n').filter(Boolean).map((l) => { const [sha, at, ...r] = l.split('\x1f'); return { sha: sha!, at: at!, subject: r.join('\x1f') } })
}
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
/** One commit's own change (against its first parent; the empty tree for a root commit). */
export async function diffCommit(cwd: string | GitRun, sha: string, only?: string): Promise<CodeDiffFile[]> {
  const parent = (await runner(cwd)(['rev-list', '--parents', '-n', '1', sha])).trim().split(/\s+/)[1] ?? EMPTY_TREE
  return diffRange(cwd, parent, sha, only)
}

/** The base a new task branch starts from. With an `origin` remote: `origin/<branch>` after `git fetch origin <branch>`; a failed fetch (offline) keeps the local ref and sets `stale`. Never the checkout's HEAD. */
export interface ResolvedBase { ref: string; /** e.g. origin/main, for display. */ base: string; sha?: string; stale?: boolean; hasOrigin: boolean }
export async function resolveBase(repoPath: string, configured: string, signal?: AbortSignal): Promise<ResolvedBase> {
  const hasOrigin = await git(repoPath, ['remote', 'get-url', 'origin']).then(() => true, () => false)
  const slash = configured.indexOf('/')
  const remote = slash > 0 ? configured.slice(0, slash) : undefined
  const sha = (r: string) => git(repoPath, ['rev-parse', '-q', '--verify', r]).then((x) => x.trim() || undefined, () => undefined)
  if (!hasOrigin || (remote && remote !== 'origin')) {
    const got = await sha(configured)
    const local = !got && remote ? await sha(configured.slice(slash + 1)) : undefined // `origin/main` configured but the remote is gone: the local branch of that name
    return local ? { ref: configured.slice(slash + 1), base: configured.slice(slash + 1), sha: local, hasOrigin } : { ref: configured, base: configured, sha: got, hasOrigin }
  }
  const name = remote ? configured.slice(slash + 1) : configured
  const ref = `origin/${name}`
  let stale = false
  try { await git(repoPath, ['fetch', 'origin', name], { timeout: 30_000, ...(signal ? { signal } : {}) }) } catch { if (signal?.aborted) throw new Error('Cancelled'); stale = true }
  const got = await sha(ref)
  if (got) return { ref, base: ref, sha: got, hasOrigin, ...(stale ? { stale } : {}) }
  const local = await sha(name) // the remote branch is unknown here (offline first run): the local branch of that name
  return local ? { ref: name, base: name, sha: local, hasOrigin, stale: true } : { ref, base: ref, hasOrigin, ...(stale ? { stale } : {}) }
}
