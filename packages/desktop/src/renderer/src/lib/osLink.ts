/** The navigate targets main/links.ts makes for a link another app handed to Tabs, decoded. Anything else (null) is an ordinary view target. */
export type OsTarget =
  | { kind: 'link'; url: string }
  | { kind: 'file'; path: string }
  | { kind: 'draft'; text: string; agentId: string; stripped: boolean; start?: { repo?: string; model?: string; pr?: string } }
  | { kind: 'signin'; provider: string }

export function osTarget(target: string): OsTarget | null {
  try {
    if (target.startsWith('link:')) return { kind: 'link', url: target.slice(5) }
    if (target.startsWith('htmlfile:')) return { kind: 'file', path: target.slice(9) }
    if (target.startsWith('signin:')) { const p = target.slice(7); return { kind: 'signin', provider: p === 'done' ? '' : p } }
    if (target.startsWith('draft:')) {
      const [flag, agent, text, start] = target.slice(6).split(':') // every part is URI-encoded: no ':' inside
      return { kind: 'draft', stripped: flag === '1', agentId: decodeURIComponent(agent ?? ''), text: decodeURIComponent(text ?? ''), ...(start ? { start: JSON.parse(decodeURIComponent(start)) as { repo?: string; model?: string; pr?: string } } : {}) }
    }
  } catch { /* a malformed escape: not ours */ }
  return null
}

/** A boathouse://draft link that fills a draft with `text` (up to 8,000 characters) when opened. It never sends and changes no permission. */
export const promptLink = (text: string, agentId?: string, start: { repo?: string; model?: string; pr?: string } = {}): string =>
  `boathouse://draft?${Object.entries({ text: text.slice(0, 8000), agent: agentId, ...start }).flatMap(([k, v]) => (v ? [`${k}=${encodeURIComponent(v)}`] : [])).join('&')}`
