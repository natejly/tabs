// Pure parsing for "check out a pull request" (pull.ts): no imports, so it loads anywhere.
/** A pull request or merge request named by number ("42", "#42") or by its web address. `repo` is the "host/owner/repo" the address names, to check against origin. */
export function parsePrRef(input: string): { n: number; kind?: 'pull' | 'mr'; repo?: string } | undefined {
  const t = input.trim()
  const num = /^#?(\d{1,7})$/.exec(t)
  if (num) return { n: Number(num[1]) }
  let u: URL
  try { u = new URL(t) } catch { return undefined }
  const m = /^\/(.+?)\/(?:-\/)?(pulls?|merge_requests)\/(\d{1,7})(?:\/|$)/.exec(u.pathname)
  if (!m || !/^https?:$/.test(u.protocol)) return undefined
  return { n: Number(m[3]), kind: m[2] === 'merge_requests' ? 'mr' : 'pull', repo: `${u.host}/${m[1]}`.toLowerCase() }
}
/** origin's address as "host/owner/repo" (https, ssh and scp forms). */
export const originRepo = (url: string): string => url.trim().replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(/:(?!\d+\/)/, '/').replace(/^([^/]+):\d+\//, '$1/').replace(/(\.git)?\/?$/, '').toLowerCase()

