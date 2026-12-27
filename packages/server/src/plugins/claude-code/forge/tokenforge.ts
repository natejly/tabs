// What the token-signed forges (Bitbucket, GitCafe, TanStack Source, Cursor Origin) share: reading a pull request reference, the plain-words problem line, and the tail of a log.
import { SETTINGS_PATHS } from '@boathouse/protocol'
import { forgeCall, ForgeCallError, hasToken } from '../../sourcecontrol/gateway.js'
import { HOSTS, type TokenKind } from '../../sourcecontrol/hosts.js'
import { enabled } from '../../sourcecontrol/tokens.js'
import type { Remote } from './types.js'

export { ForgeCallError }
/** A pull request number, or a branch to look up. A link counts only on one of `hosts` (the remote's own host included): no link ever picks where a token goes. */
export function refOf(ref0: string, remote: Remote | undefined, hosts: string[], link: RegExp): { n: string } | { branch: string } | undefined {
  if (/^\d{1,9}$/.test(ref0)) return { n: ref0 }
  if (!/^https?:\/\//i.test(ref0)) return /^(?![-@])[\w./:@-]{1,300}$/.test(ref0) ? { branch: ref0.replace(/^refs\/heads\//, '') } : undefined
  try {
    const u = new URL(ref0), h = u.hostname.toLowerCase()
    if (!hosts.includes(h) && h !== remote?.host) return undefined
    const n = link.exec(u.pathname)?.[1]
    return n ? { n } : undefined
  } catch { return undefined }
}
/** `a/b` from where origin points (two segments, plain characters). */
export function repoOf(remote: Remote | undefined, what: string): string {
  const p = (remote?.path ?? '').replace(/^\/+/, '')
  if (!/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(p) || p.split('/').some((s) => s === '.' || s === '..')) throw new Error(`this folder has no origin on ${what} Tabs can read an owner and repository from`)
  return p
}
/** Why this kind cannot be used from here, or undefined when a token is available. */
export async function tokenProblem(kind: TokenKind, host?: string): Promise<string | undefined> {
  const d = HOSTS[kind]
  if (!enabled()) return `${d.label} needs a token and source control tokens are off. Turn them on in ${SETTINGS_PATHS.gitHosts}`
  return (await hasToken(kind, host)) ? undefined : `${d.label} has no token. Save one in ${SETTINGS_PATHS.gitHosts}, or set ${d.env[0]} on the server`
}
export const why = (e: unknown, fallback: string): string => (e instanceof ForgeCallError || e instanceof Error ? e.message.split('\n')[0]!.slice(0, 200) : fallback)
export const tail = (s: string, lines: number): string => s.replace(/\u001b\[[0-9;]*m/g, '').trimEnd().split('\n').slice(-lines).join('\n')
export const WIP = /^\s*(\[wip\]|wip:|draft:|\[draft\])/i
export type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- host JSON, read defensively
