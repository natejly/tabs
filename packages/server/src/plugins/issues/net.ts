// The HTTP seam for Linear and Jira (tests replace `net.fetch`). Errors never carry the credential.
import { IssueError } from './types.js'

export const net = { fetch: (url: string, init: RequestInit): Promise<Response> => globalThis.fetch(url, init) }

export async function call<T = unknown>(url: string, init: RequestInit, who: string): Promise<T> {
  if (!url.startsWith('https://')) throw new IssueError(`${who} must be reached over https`, 400)
  let r: Response
  try { r = await net.fetch(url, { ...init, signal: AbortSignal.timeout(20_000), redirect: 'error' }) } catch (e) { throw new IssueError(`Could not reach ${who}: ${(e as Error).name === 'TimeoutError' ? 'timed out' : 'network error'}`) }
  const text = await r.text()
  if (r.status === 401 || r.status === 403) throw new IssueError(`${who} rejected the saved sign-in (${r.status}). Save the token again in Settings.`, 401)
  if (!r.ok) throw new IssueError(`${who} answered ${r.status}: ${text.replace(/\s+/g, ' ').slice(0, 160)}`)
  if (!text) return undefined as T
  try { return JSON.parse(text) as T } catch { throw new IssueError(`${who} answered with something that is not JSON`) }
}
