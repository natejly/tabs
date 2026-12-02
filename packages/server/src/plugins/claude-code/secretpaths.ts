import os from 'node:os'
import path from 'node:path'
import { real } from './realpath.js'

/** Secret-path knowledge with no gate or runner imports: policy.ts (the hook gate) and scratch.ts (codex-cli's closure) both read it. */
export const SECRET = /(^|\/)\.env(\.(?!example|sample|template)[\w.-]+)?$|\.(pem|p12|pfx|key|keychain|keychain-db)$|(^|\/)(id_rsa|id_ed25519|id_ecdsa|\.netrc|\.npmrc|\.pgpass|credentials(\.json)?)$|\/\.(ssh|aws|gnupg|kube)\/|Library\/Keychains|(^|\/)server\.json\b|(^|\/)service-account[^/]*\.json$|(^|\/)secrets\.ya?ml$|\.pem\.[^/]*$|(^|\/)\.(boathouse|grokbot-clone)(\/|$)/
/** Folders under the home folder that hold credentials, keys or tokens: the folder, anything under it, and the owner's server data folder. */
export const HOME_SECRET_DIRS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.config/gh', '.config/glab-cli', '.config/tea', '.netrc', 'Library/Keychains', '.password-store', '.boathouse', '.grokbot-clone',
  // the coding agents' own sign-in and config folders: tokens, auth.json, .credentials.json, session transcripts
  '.cursor', '.codex', '.claude', '.claude.json', '.config/opencode', '.local/share/opencode', '.gemini', '.t3',
  // Boathouse's own signing key and Electron userData (cookie stores), browsers' profiles and cookies, mail and messages, shell history, other tools' tokens
  '.boathouse-signing', 'Library/Application Support/Boathouse', 'Library/Application Support/@grokbot', 'Library/Application Support/grokbot', 'Library/Application Support/Grok Bot',
  'Library/Application Support/Google', 'Library/Application Support/BraveSoftware', 'Library/Application Support/Arc', 'Library/Application Support/Firefox', 'Library/Cookies', 'Library/Safari', 'Library/Messages', 'Library/Mail',
  // the same stores on Linux (XDG): the app's own Electron userData, browser profiles, keyrings, cloud CLIs
  '.config/Tabs', '.config/Boathouse', '.config/boathouse-desktop', '.config/@boathouse', '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge', '.mozilla', '.local/share/keyrings', '.config/gcloud', '.vault-token', '.pki',
  '.zsh_history', '.bash_history', '.supabase', '.config/github-copilot', 'Library/Application Support/com.vercel.cli', '.cache/huggingface', '.terraform.d', '.npmrc', '.pypirc', '.git-credentials']
export const secretRoots = (i: { dataRoot?: string }): string[] => [...HOME_SECRET_DIRS.map((d) => path.join(os.homedir(), d)), ...(i.dataRoot ? [i.dataRoot] : [])].flatMap((d) => [d, real(d)])
export const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)
/** The secret folder a path the owner picks as a project's home is, or is under (any spelling of the case), or undefined. Used by Turn into project. */
export function secretDest(dataRoot: string | undefined, abs: string): string | undefined {
  const rl = real(abs), lo = (x: string): string => x.toLowerCase()
  const hit = secretRoots({ dataRoot }).find((d) => [abs, rl].some((x) => under(lo(x), lo(d))))
  return hit ? path.basename(hit) : SECRET.test(abs) || SECRET.test(rl) ? path.basename(abs) : undefined
}
