import { isWebUrl } from '../shared/webUrl'

/** Longest prompt a draft link may carry. */
export const DRAFT_MAX = 8000
// Zero-width, bidi and other invisible characters can hide text in a link that fills the composer: they are stripped, and the owner is told.
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F­​-‏‪-‮⁠-⁯﻿]/g

/** boathouse://draft?text=…[&agent=<id>] -> what the composer gets. The text is only ever put in the draft; nothing sends. */
export function parseDraftLink(link: string): { text: string; agentId: string; stripped: boolean } | undefined {
  try {
    const u = new URL(link)
    if (u.protocol !== 'boathouse:' || u.host !== 'draft') return undefined
    const raw = u.searchParams.get('text') ?? u.searchParams.get('prompt') ?? ''
    const text = raw.replace(INVISIBLE, '').slice(0, DRAFT_MAX)
    if (!text.trim()) return undefined
    const agent = u.searchParams.get('agent') ?? ''
    return { text, agentId: /^[\w-]{1,64}$/.test(agent) ? agent : '', stripped: text.length !== raw.length }
  } catch { return undefined }
}

/** boathouse://signin?provider=<id> (a provider's sign-in page sends the owner back here) or boathouse://signin/done -> the provider, or '' for the done link. */
export function parseSigninLink(link: string): { provider: string } | undefined {
  try {
    const u = new URL(link)
    if (u.protocol !== 'boathouse:' || u.host !== 'signin') return undefined
    if (u.pathname === '/done') return { provider: '' }
    const p = u.searchParams.get('provider') ?? ''
    return /^[\w.-]{1,40}$/.test(p) ? { provider: p } : undefined
  } catch { return undefined }
}

/** What the renderer's navigate() is told for a link the OS handed us, or null when it is none of these. */
export function osLinkTarget(link: string): string | null {
  if (isWebUrl(link)) return `link:${link}`
  const d = parseDraftLink(link)
  if (d) return `draft:${d.stripped ? 1 : 0}:${encodeURIComponent(d.agentId)}:${encodeURIComponent(d.text)}`
  const s = parseSigninLink(link)
  if (s) return s.provider ? `signin:${s.provider}` : 'signin:done'
  return null
}

/** A local .html file macOS asked us to open (open-file): its absolute path, else null. */
export const osHtmlFile = (p: string): string | null => (/^\//.test(p) && /\.html?$/i.test(p) ? p : null)

/** Biggest file the app attaches from the OS (a drop on the Dock icon, Open With); the composer's own limit still applies. */
export const OS_ATTACH_MAX = 25 * 1024 * 1024
const ATTACH_TYPES: Record<string, string> = { pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
/** Any other file macOS asked us to open (open-file): attaches to the front chat. Its absolute path and MIME type, else null (HTML opens as a page tab instead). */
export function osAttachFile(p: string): { path: string; name: string; type: string } | null {
  if (!/^\//.test(p) || osHtmlFile(p)) return null
  const name = p.slice(p.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  const type = dot < 0 ? undefined : ATTACH_TYPES[name.slice(dot + 1).toLowerCase()]
  return type ? { path: p, name, type } : null
}
