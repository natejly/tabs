import type { CodeLinkedIssue } from '@boathouse/protocol'
import { req } from '../../api'

export type Tracker = 'github' | 'gitlab' | 'forgejo' | 'azure' | 'linear' | 'jira' | 'gitcafe' | 'tanstack'
export interface Actor { login: string; name?: string }
export interface IssueState { category: 'open' | 'closed'; name: string; closeReason?: string }
export interface Label { name: string; color?: string }
export interface Ref { tracker: Tracker; scope: string; key: string; host?: string; accountId?: string }
export interface Summary extends Ref {
  host: string; displayKey: string; title: string; url: string; author: Actor | null; state: IssueState; createdAt: string; updatedAt: string; closedAt: string | null
  assignees: Actor[]; labels: Label[]; commentCount: number; scopeTitle?: string
}
export interface Reaction { content: string; count: number }
export interface Comment { id: string; author: Actor | null; body: string; createdAt: string; url: string | null; internal?: boolean; reactions?: Reaction[] }
export interface Event { id: string; kind: string; actor: Actor | null; createdAt: string; detail: string | null; url?: string }
export interface LinkedPr { repository: string; number: number; title: string; url: string; state: 'open' | 'merged' | 'closed'; isDraft: boolean; closesIssue: boolean }
export interface Caps { create: boolean; edit: boolean; comment: boolean; labels: boolean; assignees: boolean; linkedPullRequests: boolean; events: boolean; search: boolean; mentions: boolean; internalComments?: boolean; reactions?: boolean }
export interface Detail extends Summary { body: string; caps: Caps; states: IssueState[]; viewer: string | null; comments: Comment[]; events: Event[]; linkedPullRequests: LinkedPr[]; commentAudiences?: boolean; reactions?: Reaction[] }
export interface Account { id: string; kind: 'linear' | 'jira'; label: string; site?: string; email?: string }
export interface Scope { id: string; tracker: Tracker; scope: string; host?: string; accountId?: string; title?: string }
export interface IssuesConfig { accounts: Account[]; scopes: Scope[]; detected: Scope[]; trackers: { kind: Tracker; label: string; caps: Caps }[] }
export interface Patch { title?: string; body?: string; state?: string; addLabels?: string[]; removeLabels?: string[]; addAssignees?: string[]; removeAssignees?: string[] }
export interface ListParams { state: 'open' | 'closed' | 'all'; involvement: 'all' | 'assigned' | 'authored' | 'mentioned'; sort: 'updated' | 'created'; q?: string; label?: string; assignee?: string; tracker?: Tracker; scope?: string }
export interface ListResult { entries: Summary[]; errors: { scope: string; tracker: Tracker; error: string }[] }

const q = encodeURIComponent
const qs = (o: object): string => Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${q(String(v))}`).join('&')
export const refOf = (s: Ref): Ref => ({ tracker: s.tracker, scope: s.scope, key: s.key, ...(s.host ? { host: s.host } : {}), ...(s.accountId ? { accountId: s.accountId } : {}) })

export const issuesApi = {
  config: () => req<IssuesConfig>('GET', '/api/issues/config'),
  addAccount: (b: { kind: 'linear' | 'jira'; label: string; site?: string; email?: string; token: string }) => req<{ account: Account }>('POST', '/api/issues/accounts', b),
  removeAccount: (id: string) => req('DELETE', `/api/issues/accounts/${q(id)}`),
  addScope: (b: { tracker: Tracker; scope: string; host?: string; accountId?: string; title?: string }) => req<{ scope: Scope }>('POST', '/api/issues/scopes', b),
  removeScope: (id: string) => req('DELETE', `/api/issues/scopes/${q(id)}`),
  list: (p: ListParams) => req<ListResult>('GET', `/api/issues?${qs(p)}`),
  detail: (r: Ref) => req<Detail>('GET', `/api/issues/detail?${qs(refOf(r))}`),
  byUrl: (url: string) => req<Detail>('GET', `/api/issues/by-url?url=${q(url)}`),
  update: (ref: Ref, patch: Patch) => req<Detail>('POST', '/api/issues/update', { ref: refOf(ref), patch }),
  comment: (ref: Ref, body: string, audience?: 'internal' | 'public') => req<Detail>('POST', '/api/issues/comment', { ref: refOf(ref), body, ...(audience ? { audience } : {}) }),
  react: (ref: Ref, content: string, on: boolean, commentId?: string) => req<Detail>('POST', '/api/issues/react', { ref: refOf(ref), content, on, ...(commentId ? { commentId } : {}) }),
  options: (r: Omit<Ref, 'key'>) => req<{ labels: Label[]; people: string[] }>('GET', `/api/issues/options?${qs(r)}`),
}
export const issueLinkApi = {
  list: (sessionId: string) => req<CodeLinkedIssue[]>('GET', `/api/claude-code/sessions/${q(sessionId)}/issues`),
  link: (sessionId: string, i: CodeLinkedIssue) => req<CodeLinkedIssue[]>('POST', `/api/claude-code/sessions/${q(sessionId)}/issues`, i),
  unlink: (sessionId: string, url: string) => req<CodeLinkedIssue[]>('DELETE', `/api/claude-code/sessions/${q(sessionId)}/issues`, { url }),
  sessions: (url: string) => req<{ id: string; title: string; state: string; agentId: string }[]>('GET', `/api/claude-code/issues/sessions?url=${q(url)}`),
}
export const linkOf = (d: Summary): CodeLinkedIssue => ({ url: d.url, tracker: d.tracker, scope: d.scope, key: d.key, displayKey: d.displayKey, title: d.title, state: d.state.category })
