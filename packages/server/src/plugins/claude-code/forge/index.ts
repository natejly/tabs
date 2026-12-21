import { SETTINGS_PATHS, type CodeForge } from '@boathouse/protocol'
import { git } from '../git.js'
import { azure } from './azure.js'
import { bitbucket } from './bitbucket.js'
import { createAllowed } from './cli.js'
import { detectForge, parseRemote } from './detect.js'
import { forgejo } from './forgejo.js'
import { gitcafe } from './gitcafe.js'
import { origin } from './origin.js'
import { tanstack } from './tanstack.js'
import { forgeOff } from './offer.js'
import { github } from './github.js'
import { gitlab } from './gitlab.js'
import type { Forge, PrLookup, Remote, RuleResult } from './types.js'

export { createAllowed } from './cli.js'
export { forgeOff } from './offer.js'
export { detectForge, parseRemote } from './detect.js'
export { ForgeRefused } from './types.js'
export type { Forge, ForgeRead, ForgeReadResult, PrLookup, PrView, Remote, RuleResult } from './types.js'

export const FORGES: Record<CodeForge, Forge> = { github, gitlab, bitbucket, azure, forgejo, gitcafe, tanstack, origin }
/** Absent kind = GitHub: records from before forges existed. */
export const forgeOf = (kind?: CodeForge): Forge => (kind && Object.hasOwn(FORGES, kind) ? FORGES[kind] : github)

/** Where origin points for the folder (host and path only; the URL may carry a token and is dropped here). */
export async function remoteOf(cwd: string | undefined): Promise<Remote | undefined> {
  if (!cwd) return undefined
  try { return parseRemote(await git(cwd, ['remote', 'get-url', 'origin'])) } catch { return undefined }
}

/** Why a PR/MR cannot be opened for this origin URL, or undefined when its CLI is installed and signed in. `override` is the repo's forge setting. */
export async function forgeProblem(originUrl?: string, override?: CodeForge): Promise<string | undefined> {
  const remote = parseRemote(originUrl)
  const f = forgeOf(override ?? detectForge(remote))
  return forgeOff(f.kind) ? `${f.label} is switched off in ${SETTINGS_PATHS.claudeCode} > Source control` : f.problem(remote)
}

/** The forge a new task will use, for the ship record. */
export const forgeKindFor = (originUrl?: string, override?: CodeForge): CodeForge => override && Object.hasOwn(FORGES, override) ? override : detectForge(parseRemote(originUrl))

/** Look a change request up on the task's forge (`kind` from its ship record). Read-only; see each forge's allowlist. */
export async function viewPr(ref: string, cwd?: string, kind?: CodeForge): Promise<PrLookup> {
  const f = forgeOf(kind)
  return f.view(ref, cwd, f === github ? undefined : await remoteOf(cwd))
}

/** The last change-request URL the worker wrote for this forge: its claim, which the server then checks. */
export const claimedPr = (message: string | undefined, kind?: CodeForge): string | undefined => message?.match(forgeOf(kind).claim)?.at(-1)

const BY_BIN: Record<string, Forge> = { glab: gitlab, az: azure, tea: forgejo }
/** policy.ts hook: a rule for glab, tea and az commands (gh stays in policy.ts), undefined for any other program or an az command with no special rule. */
export const forgeRule = (bin: string, args: string[]): RuleResult | undefined => (!Object.hasOwn(BY_BIN, bin) ? undefined : args.length === 1 && args[0] === '--version' ? { r: 'allow', why: `${bin} --version` } : BY_BIN[bin]!.rule(args))

/** Does this address name a change request inside the repository `o` (origin of a folder)? The rest of the path must be a plain pull-request path: no `..`, no empty parts, no escapes. */
const inside = (o: Remote, p: Remote): boolean => {
  const at = o.path.toLowerCase(), q = p.path.toLowerCase()
  return o.host === p.host && (q === at || (q.startsWith(`${at}/`) && /^[\w.-]+(?:\/[\w.-]+)*$/.test(q.slice(at.length + 1)) && !q.slice(at.length + 1).split('/').some((x) => x === '.' || x === '..')))
}
/** False when the change request is in another repository than the folder's origin (a fork, a same-named branch elsewhere). Undefined parts (no origin, an odd URL) never block. */
export async function prInRepo(prUrl: string, cwd: string | undefined): Promise<boolean> {
  const o = await remoteOf(cwd), p = parseRemote(prUrl)
  if (!o || !p) return true
  return inside(o, p)
}
/** The same test, failing closed: no origin, no folder or an address that does not parse is "not in it". For what a Bot may reach with the owner's login. */
export async function prInRepoStrict(prUrl: string, cwd: string | undefined): Promise<boolean> {
  const o = await remoteOf(cwd), p = parseRemote(prUrl)
  return !!o && !!p && inside(o, p)
}
