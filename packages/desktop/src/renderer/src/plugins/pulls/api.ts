import type { CodeDiffFile, CodeReviewRes } from '@boathouse/protocol'
import { req } from '../../api'
import type { Row, StateFilter } from './model'

export interface Lists { me: string; review: Row[]; authored: Row[]; others: Row[] }
export interface TimelineItem { at: string; who: string; kind: 'commit' | 'review' | 'comment'; text: string; id?: string; url?: string; bot?: boolean; minimized?: boolean; dismissed?: boolean; stale?: boolean; reactions: { content: string; count: number; mine: boolean }[] }
export interface Detail extends Row {
  id: string; body: string; base: string; head: string; sha: string; autoMerge: boolean; mergeState: string; cross: boolean; maintainerEdits: boolean
  commits: { sha: string; subject: string }[]; reactions: TimelineItem['reactions']; checkRuns: { name: string; state: string; url: string }[]; timeline: TimelineItem[]; breakdown: Record<'code' | 'tests' | 'mocks' | 'generated' | 'docs', number>
}
export interface StackLayer { number: number; title: string; draft: boolean; sha: string; branch: string; state: 'open' | 'merged' | 'closed'; url: string }
export interface Stack { number: number; base: string; url: string; layers: StackLayer[] }
export interface StackBody { action: 'merge' | 'rebase' | 'auto-merge'; method: Method; id?: string; heads: { number: number; sha: string }[] }
export interface Artifact { number: number; name: string; author: string | null; commitSha: string | null; markdown: string | null; htmlUpdatedAt?: string }
export interface Artifacts { items: Artifact[]; hasNextPage: boolean; html?: string }
export interface ThreadComment { id: string; who: string; body: string; at: string; url: string; canEdit: boolean }
export interface Thread { id: string; path: string; line: number; startLine: number; side: 'LEFT' | 'RIGHT'; resolved: boolean; outdated: boolean; canResolve: boolean; comments: ThreadComment[] }
export interface Review { sha: string; prId: string; threads: Thread[] }
export interface Draft { id: string; path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string }
export type Verdict = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'
export type Method = 'merge' | 'squash' | 'rebase'
export type Action = 'merge' | 'auto-merge' | 'disable-auto' | 'ready' | 'draft' | 'close' | 'reopen' | 'update-branch' | 'revert' | 'dequeue' | 'delete-branch' | 'maintainer-edits' | 'approve-workflows'
export interface ActBody { action: Action; method?: Method; deleteBranch?: boolean; comment?: string; rebase?: boolean; id?: string; branch?: string; sha?: string; on?: boolean }
export interface PullsConfig { mergeMethod: Method; repoMethods: Record<string, Method>; machineId: string; mode: 'off' | 'read' | 'act' }
const q = encodeURIComponent
export const pullsApi = {
  list: (state: StateFilter) => req<Lists>('GET', `/api/pulls?state=${state}`),
  view: (url: string) => req<Detail>('GET', `/api/pulls/view?url=${q(url)}`),
  preview: (url: string) => req<Row>('GET', `/api/pulls/preview?url=${q(url)}`),
  options: (repo: string) => req<{ labels: { name: string; color: string }[]; people: string[]; teams: string[] }>('GET', `/api/pulls/options?repo=${q(repo)}`),
  act: (url: string, b: ActBody) => req<{ ok: true; out: string }>('POST', '/api/pulls/action', { url, ...b }),
  edit: (url: string, b: { title?: string; body?: string; addLabels?: string[]; removeLabels?: string[]; addReviewers?: string[]; removeReviewers?: string[] }) => req('POST', '/api/pulls/edit', { url, ...b }),
  react: (id: string, content: string, on: boolean) => req('POST', '/api/pulls/react', { id, content, on }),
  editComment: (id: string, body: string) => req('POST', '/api/pulls/comment', { id, body }),
  guide: (url: string) => req<CodeReviewRes>('GET', `/api/pulls/guide?url=${q(url)}`),
  writeGuide: (url: string) => req<CodeReviewRes>('POST', '/api/pulls/guide', { url }),
  diff: (url: string, commit?: string) => req<{ files: CodeDiffFile[] }>('GET', `/api/pulls/diff?url=${q(url)}${commit ? `&commit=${commit}` : ''}`),
  review: (url: string) => req<Review>('GET', `/api/pulls/review?url=${q(url)}`),
  artifacts: (url: string, page: number, commit?: string, html?: number) => req<Artifacts>('GET', `/api/pulls/artifacts?url=${q(url)}&page=${page}${commit ? `&commit=${commit}` : ''}${html ? `&html=${html}` : ''}`),
  stack: (url: string) => req<{ stack: Stack | null }>('GET', `/api/pulls/stack?url=${q(url)}`),
  stackAct: (url: string, b: StackBody) => req<{ ok: true; landed: number }>('POST', '/api/pulls/stack-action', { url, ...b }),
  head: (url: string) => req<{ sha: string }>('GET', `/api/pulls/head?url=${q(url)}`),
  thread: (b: { kind: 'resolve' | 'unresolve'; id: string } | { kind: 'reply' | 'edit'; id: string; body: string }) => req('POST', '/api/pulls/thread', b),
  submit: (b: { url: string; prId: string; sha: string; event: Verdict; body: string; comments: Omit<Draft, 'id'>[] }) => req('POST', '/api/pulls/submit-review', b),
  prRepos: (input: string) => req<{ id: string; label: string; path: string }[]>('GET', `/api/claude-code/pr-repos?input=${q(input)}`),
  config: () => req<{ config: PullsConfig; projectMethods?: Record<string, Method>; machines: { id: string; label: string }[] }>('GET', '/api/pulls/config'),
  putConfig: (c: PullsConfig) => req<{ config: PullsConfig }>('PUT', '/api/pulls/config', c),
}
export const pullsLinkApi = {
  link: (sessionId: string, url: string) => req('POST', `/api/claude-code/sessions/${q(sessionId)}/prs`, { url }),
  unlink: (sessionId: string, url: string) => req('DELETE', `/api/claude-code/sessions/${q(sessionId)}/prs`, { url }),
  /** Is this pull request one of the session's (linked by hand, or the one Tabs opened for it and the owner has not dismissed)? */
  isLinked: async (sessionId: string, url: string): Promise<boolean> => {
    const s = await req<{ linkedPrs?: { url: string }[]; result?: { pr?: { url: string } }; dismissedPrs?: string[] }>('GET', `/api/claude-code/sessions/${q(sessionId)}`)
    return !!s.linkedPrs?.some((p) => p.url === url) || (s.result?.pr?.url === url && !s.dismissedPrs?.includes(url))
  },
}
