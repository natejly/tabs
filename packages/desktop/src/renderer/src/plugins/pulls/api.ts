import { req } from '../../api'
import type { Row, StateFilter } from './model'

export interface Lists { me: string; review: Row[]; authored: Row[]; others: Row[] }
export interface TimelineItem { at: string; who: string; kind: 'commit' | 'review' | 'comment'; text: string; id?: string; url?: string; bot?: boolean; minimized?: boolean; dismissed?: boolean; stale?: boolean; reactions: { content: string; count: number; mine: boolean }[] }
export interface Detail extends Row {
  id: string; body: string; base: string; head: string; sha: string; autoMerge: boolean; mergeState: string; cross: boolean; maintainerEdits: boolean
  reactions: TimelineItem['reactions']; checkRuns: { name: string; state: string; url: string }[]; timeline: TimelineItem[]; breakdown: Record<'code' | 'tests' | 'mocks' | 'generated' | 'docs', number>
}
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
  config: () => req<{ config: PullsConfig; projectMethods?: Record<string, Method>; machines: { id: string; label: string }[] }>('GET', '/api/pulls/config'),
  putConfig: (c: PullsConfig) => req<{ config: PullsConfig }>('PUT', '/api/pulls/config', c),
}
export const pullsLinkApi = {
  link: (sessionId: string, url: string) => req('POST', `/api/claude-code/sessions/${q(sessionId)}/prs`, { url }),
  unlink: (sessionId: string, url: string) => req('DELETE', `/api/claude-code/sessions/${q(sessionId)}/prs`, { url }),
}
