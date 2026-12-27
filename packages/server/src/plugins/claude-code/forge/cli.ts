import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { apiReadOnly, wordsAfter } from '../../../destructive.js'
import { ForgeRefused, type CreateShape, type RuleResult } from './types.js'

/** Test seam, like gh.ts and git.ts: the real CLIs are fake scripts on PATH in tests. */
export const env = { execFile: promisify(execFile) as (file: string, args: string[], o: { cwd?: string; timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv }) => Promise<{ stdout: string | Buffer }> }

export type Pat = string | ((a: string) => boolean)
const matches = (shapes: Pat[][], a: string[]): boolean => shapes.some((p) => p.length === a.length && p.every((x, i) => (typeof x === 'string' ? x === a[i] : x(a[i]!))))

/** A branch, number or ref: no leading dash, no shell or URL syntax beyond what a branch name uses. */
export const REF = /^(?![-@])[\w./:@-]{1,300}$/
export const ref: Pat = (a) => REF.test(a)
export const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i
export const host: Pat = (a) => HOST.test(a)
export const number: Pat = (a) => /^\d{1,9}$/.test(a)

/** One forge CLI, only through its allowlist: anything else throws before spawning (so no merge, login, api write or flag injection can ever reach it). Arguments are an argv array, never a shell string. */
export function cliFor(bin: string, shapes: Pat[][], extraEnv: Record<string, string>, lateEnv?: () => Promise<Record<string, string>>) {
  return async (args: string[], cwd?: string, timeout = 15_000): Promise<string> => {
    if (!matches(shapes, args)) throw new ForgeRefused(`${bin} ${args.join(' ')} is not allowed`.slice(0, 200))
    return String((await env.execFile(bin, args, { ...(cwd ? { cwd } : {}), timeout, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', ...extraEnv, ...(lateEnv ? await lateEnv() : {}) } })).stdout)
  }
}

const INSTALL: Record<string, readonly [brew: string, page: string]> = { glab: ['glab', 'https://gitlab.com/gitlab-org/cli'], az: ['azure-cli', 'https://learn.microsoft.com/cli/azure/install-azure-cli'], tea: ['tea', 'https://gitea.com/gitea/tea'] }
/** What to do about a missing host tool: the Homebrew line on a Mac, the tool's own install page elsewhere. */
export const notInstalled = (cli: string, platform: string = process.platform): string => `${cli} is not installed. ${platform === 'darwin' ? `Install it with: brew install ${INSTALL[cli]![0]}` : `Install it from ${INSTALL[cli]![1]}`}`
export const isMissing = (e: unknown): boolean => (e as { code?: unknown }).code === 'ENOENT'
export const errText = (e: unknown): string => { const x = e as { stderr?: unknown; message?: string }; return String(x.stderr ?? x.message ?? '') }
export const firstLine = (s: string, fallback: string): string => s.split('\n').find((l) => l.trim())?.trim().slice(0, 160) || fallback

/**
 * May this argv (already split by the shell parser) be pre-authorised? It must be `shape.cmd` then only the shape's flags, each at most once, with --base/--head (or the forge's own names) equal to the task's, and the base flag present.
 * Anything else (force, other base or head, --web, --repo, merge, short flags) is false and takes the normal approval path.
 */
/** An `api` call is allowed outright only as a pure read (destructive.ts apiReadOnly); anything else asks and goes outward. `a` = args after `api`. */
export const apiRule = (who: string, a: string[]): RuleResult => (apiReadOnly(a) ? { r: 'allow', why: `${who} api GET` } : { r: 'ask', why: `${who} api write, request body or unusual flags`, out: true })

export function createAllowed(shape: CreateShape | undefined, argv: string[], base: string, branch: string): boolean {
  if (!shape || argv.length < shape.cmd.length || !shape.cmd.every((x, i) => argv[i] === x)) return false
  const a = argv.slice(shape.cmd.length)
  const seen = new Set<string>()
  for (let i = 0; i < a.length; i++) {
    const f = a[i]!
    const kind = Object.hasOwn(shape.flags, f) ? shape.flags[f] : undefined
    if (!kind || seen.has(f)) return false
    seen.add(f)
    if (kind === 'bool') continue
    const v = a[++i]
    if (v === undefined || v.startsWith('@')) return false // az (and others) expand a leading @ into a file's contents
    if ((kind === 'base' && v !== base) || (kind === 'head' && v !== branch) || (kind === 'tf' && v !== 'true' && v !== 'false') || (kind === 'on' && v !== 'true')) return false
  }
  return Object.entries(shape.flags).some(([f, k]) => k === 'base' && seen.has(f))
}

/** The ordered flags of a create command for a brief, e.g. `glab mr create --target-branch main ...`. */
export const createLine = (cmd: string[], flags: [string, string][]): string => [...cmd, ...flags.flatMap(([f, v]) => [f, v])].join(' ')

/** The group and the verb of a forge CLI command (`pr`, `merge`), skipping the values of -R/--repo/--login and the like between them. `odd` = another flag sits before the verb, so the verb cannot be told from a flag value. A leading flag gives nothing. */
export function sub2(a: string[]): [string?, string?, boolean?] {
  const g = a[0]
  if (!g || g.startsWith('-')) return []
  const w = wordsAfter(a, [g])
  return [g, w?.words[0], w?.odd]
}
