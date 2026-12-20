import type { CodeLinkedPr, CodeSession } from '@boathouse/protocol'

/** The session's pull requests as the header, the session list and Details show them: the one Tabs opened or found (unless dismissed), then the linked ones. */
export function prsOf(s: Pick<CodeSession, 'result' | 'linkedPrs' | 'dismissedPrs'>): CodeLinkedPr[] {
  const own = s.result?.pr
  const linked = s.linkedPrs ?? []
  return own && !s.dismissedPrs?.includes(own.url) && !linked.some((p) => p.url === own.url) ? [{ url: own.url, number: own.number, state: own.state, checks: own.checks }, ...linked] : linked
}
/** "PR #12 open", "PR #12 merged", "PR #12 open, checks failed"; a link not read yet is just "PR". */
export function prWord(p: CodeLinkedPr, extra = 0): string {
  const checks = p.state === 'open' && (p.checks === 'failed' || p.checks === 'pending') ? `, checks ${p.checks === 'failed' ? 'failed' : 'running'}` : ''
  return `PR${p.number ? ` #${p.number}` : ''}${p.state ? ` ${p.state}` : ''}${checks}${extra > 0 ? ` +${extra}` : ''}`
}
/** The session list's short form: nothing when it has no pull request. */
export const prHint = (s: Parameters<typeof prsOf>[0]): string => { const l = prsOf(s); return l[0] ? prWord(l[0], l.length - 1) : '' }
