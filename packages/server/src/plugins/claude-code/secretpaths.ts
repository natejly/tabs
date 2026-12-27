import os from 'node:os'
import path from 'node:path'
import { HOME_SECRETS, HOME_SECRETS_CODING_ONLY } from '@boathouse/protocol'
import { chosenRoots } from '@boathouse/protocol/dataroot'
import { real } from './realpath.js'

/** Secret-path knowledge with no gate or runner imports: policy.ts (the hook gate) and scratch.ts (codex-cli's closure) both read it. */
export const SECRET = /(^|\/)\.env(\.(?!example|sample|template)[\w.-]+)?$|\.(pem|p12|pfx|key|keychain|keychain-db)$|(^|\/)(id_rsa|id_ed25519|id_ecdsa|\.netrc|\.npmrc|\.pgpass|credentials(\.json)?)$|\/\.(ssh|aws|gnupg|kube)\/|Library\/Keychains|(^|\/)server\.json\b|(^|\/)service-account[^/]*\.json$|(^|\/)secrets\.ya?ml$|\.pem\.[^/]*$|(^|\/)\.(boathouse|grokbot-clone)(\/|$)/
/** Folders under the home folder that hold credentials, keys or tokens: the folder, anything under it. The list is protocol's, shared with the computer helper; the server's data folder, and others it used, are added by secretRoots. */
export const HOME_SECRET_DIRS: readonly string[] = [...HOME_SECRETS, ...HOME_SECRETS_CODING_ONLY]
export const secretRoots = (i: { dataRoot?: string }): string[] => [...HOME_SECRET_DIRS.map((d) => path.join(os.homedir(), d)), ...(i.dataRoot ? [i.dataRoot] : []), ...chosenRoots()].flatMap((d) => [d, real(d)])
export const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)
/** The secret folder a path the owner picks as a project's home is, or is under (any spelling of the case), or undefined. Used by Turn into project. */
export function secretDest(dataRoot: string | undefined, abs: string): string | undefined {
  const rl = real(abs), lo = (x: string): string => x.toLowerCase()
  const hit = secretRoots({ dataRoot }).find((d) => [abs, rl].some((x) => under(lo(x), lo(d))))
  return hit ? path.basename(hit) : SECRET.test(abs) || SECRET.test(rl) ? path.basename(abs) : undefined
}
