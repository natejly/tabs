// Text a pull request hands to an agent (T3 git-review-48). It lands in a composer to read before sending; nothing is sent from here.
export interface PrRef { repo: string; number: number; url: string; head: string; base: string }
export interface Quoted { who: string; body: string; path?: string; line?: number }

const fence = (t: string): string => { const f = '`'.repeat(Math.max(3, ...[...t.matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${f}\n${t}\n${f}` }
const where = (q: Quoted): string => (q.path ? ` on ${q.path}${q.line ? `:${q.line}` : ''}` : '')
const head = (p: PrRef): string => `Pull request ${p.repo}#${p.number} (${p.url}), branch ${p.head} into ${p.base}.`

/** A review comment or activity item, quoted for the composer ("Add to chat"). */
export const addToChat = (p: PrRef, items: Quoted[]): string => `${head(p)}\n\n${items.map((q) => `${q.who || 'Someone'} wrote${where(q)}:\n${fence(q.body)}`).join('\n\n')}`
/** "Fix in a thread": a task drafted from review comments. */
export const fixComments = (p: PrRef, items: Quoted[]): string => `${head(p)}\n\nAddress ${items.length === 1 ? 'this review comment' : 'these review comments'} on the checked-out branch. Make the change, run the relevant tests, and commit it. Do not push.\n\n${items.map((q) => `${q.who || 'Reviewer'}${where(q)}:\n${fence(q.body)}`).join('\n\n')}`
/** "Ask a question": a question about a comment or the PR, with the context quoted. */
export const askAbout = (p: PrRef, items: Quoted[]): string => `${head(p)}\n\n${items.length ? `${items.map((q) => `${q.who || 'Someone'}${where(q)}:\n${fence(q.body)}`).join('\n\n')}\n\n` : ''}My question: `
export const fixChecks = (p: PrRef, failing: { name: string; url: string }[]): string => `${head(p)}\n\nThese checks are failing. Find out why from their logs (gh run view <id> --log-failed), fix the cause on this branch, run the tests, and commit. Do not push.\n\n${failing.map((c) => `- ${c.name}${c.url ? ` (${c.url})` : ''}`).join('\n')}`
export const resolveConflicts = (p: PrRef): string => `${head(p)}\n\nThis branch conflicts with ${p.base}. Merge ${p.base} into it, resolve the conflicts so both sides' intent is kept, run the tests, and commit the merge. Do not push.`
