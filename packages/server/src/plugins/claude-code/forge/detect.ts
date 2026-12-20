import type { CodeForge } from '@boathouse/protocol'
import { HOST } from './cli.js'
import type { Remote } from './types.js'

/**
 * Reduce an origin URL to host + path. Handles https, http, git, ssh://, and scp-style `user@host:path`.
 * Credentials and ports are dropped. Anything else (a local path, `ext::` helpers, control characters, a leading dash, a host with odd characters) is undefined.
 */
export function parseRemote(raw: string | undefined): Remote | undefined {
  const url = (raw ?? '').trim()
  if (!url || url.length > 2000 || /[\s\0-\x1f\x7f\\'"`$;&|<>(){}*?!^]/.test(url) || url.startsWith('-')) return undefined
  let host: string, path: string
  const m = /^(?:(?:https?|git|ssh|git\+ssh|ssh\+git):\/\/)(?:[^@/?#]*@)?([^/?#:]+|\[[^\]]*\])(?::\d*)?(\/[^?#]*)?/i.exec(url)
  if (m) { host = m[1]!; path = m[2] ?? '' } else {
    const s = /^(?:[\w.-]+@)?([^:/@\s]+):(?!\/\/)([^?#]*)$/.exec(url) // scp-like; a bare `C:` or relative path has no dot-host and is rejected below
    if (!s) return undefined
    host = s[1]!; path = `/${s[2]!.replace(/^\/+/, '')}`
  }
  host = host.toLowerCase()
  if (!HOST.test(host) || !host.includes('.')) return undefined
  return { host, path: path.replace(/\.git\/?$/, '').replace(/\/+$/, '') }
}

/**
 * Forge from the host's labels, in T3 Code's recognition order (a host such as `gitea.github.example` is Forgejo, not GitHub). Unknown hosts act as GitHub, as they did before forges existed; the repo's `forge` setting overrides this for self-hosted names.
 */
export function detectForge(remote: Remote | undefined): CodeForge {
  const h = remote?.host
  if (!h) return 'github'
  const labels = h.split('.')
  const has = (...w: string[]): boolean => labels.some((l) => w.includes(l))
  if (h === 'codeberg.org' || has('forgejo', 'gitea')) return 'forgejo'
  if (h === 'github.com' || has('github')) return 'github'
  if (h === 'gitlab.com' || has('gitlab')) return 'gitlab'
  if (h === 'dev.azure.com' || h.endsWith('.dev.azure.com') || h.endsWith('.visualstudio.com') || h === 'visualstudio.com') return 'azure'
  if (h === 'bitbucket.org' || has('bitbucket')) return 'bitbucket'
  if (h === 'git.cafe' || h === 'staging.git.cafe') return 'gitcafe'
  if (h === 'source.tanstack.com') return 'tanstack'
  if (h === 'origin.cursor.com') return 'origin'
  return 'github'
}
