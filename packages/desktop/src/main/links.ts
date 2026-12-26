import { fileURLToPath } from 'node:url'
import { isWebUrl } from '../shared/webUrl'

/** Longest prompt a draft link may carry (T3's limit). */
export const DRAFT_MAX = 8000
// Zero-width, bidi and other invisible characters can hide text in a link that fills the composer: they are stripped, and the owner is told.
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F­​-‏‪-‮⁠-⁯﻿]/g

/** What a draft link may name for a new coding session. Anything else in the link (a permission mode, a branch) is ignored. */
export interface DraftStart { repo?: string; model?: string; pr?: string }

/** boathouse://draft?text=…[&agent=<id>][&repo=…&model=…&pr=…] -> what the composer gets. The text is only ever put in the draft; nothing sends. */
export function parseDraftLink(link: string): { text: string; agentId: string; stripped: boolean; start?: DraftStart } | undefined {
  try {
    const u = new URL(link)
    if (u.protocol !== 'boathouse:' || u.host !== 'draft') return undefined
    const raw = u.searchParams.get('text') ?? u.searchParams.get('prompt') ?? ''
    const text = raw.replace(INVISIBLE, '').slice(0, DRAFT_MAX)
    if (!text.trim()) return undefined
    const agent = u.searchParams.get('agent') ?? ''
    const param = (k: string, ok: RegExp): string | undefined => { const v = u.searchParams.get(k) ?? ''; return ok.test(v) ? v : undefined }
    const repo = param('repo', /^[\w .\/-]{1,100}$/), model = param('model', /^[\w.:\/\[\]-]{1,100}$/), pr = param('pr', /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d{1,9}$/)
    const start = repo || model || pr ? { start: { ...(repo ? { repo } : {}), ...(model ? { model } : {}), ...(pr ? { pr } : {}) } } : {}
    return { text, agentId: /^[\w-]{1,64}$/.test(agent) ? agent : '', stripped: text.length !== raw.length, ...start }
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
  if (d) return `draft:${d.stripped ? 1 : 0}:${encodeURIComponent(d.agentId)}:${encodeURIComponent(d.text)}${d.start ? `:${encodeURIComponent(JSON.stringify(d.start))}` : ''}`
  const thread = /^boathouse:\/\/thread\/([\w-]{1,80})\/([\w-]{1,80})\/?$/.exec(link)
  if (thread) return `code:${thread[1]}/${thread[2]}` // a copied session link
  const s = parseSigninLink(link)
  if (s) return s.provider ? `signin:${s.provider}` : 'signin:done'
  return null
}

/** What a launch off macOS was handed on its command line (the Linux desktop entry's %U): Tabs links and local .html files. open-url and open-file are macOS only. */
export function argvTargets(argv: readonly string[]): { links: string[]; files: string[] } {
  const links = argv.filter((a) => /^(boathouse|grokbot-clone):\/\//i.test(a))
  const files = argv.flatMap((a) => {
    try { return osHtmlFile(a.startsWith('file://') ? fileURLToPath(a) : a) ?? [] } catch { return [] } // a file: address with another host
  })
  return { links: links.slice(0, 4), files: files.slice(0, 4) }
}

/** A local .html file macOS asked us to open (open-file): its absolute path, else null. */
export const osHtmlFile = (p: string): string | null => (/^\//.test(p) && /\.html?$/i.test(p) ? p : null)
