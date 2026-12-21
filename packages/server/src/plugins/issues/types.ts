// Issues (T3 git-review-61..65): one shape for every tracker, so the page, the Bot tools and the session links read the same thing.
export type TrackerKind = 'github' | 'gitlab' | 'forgejo' | 'azure' | 'linear' | 'jira' | 'gitcafe' | 'tanstack'
export const TRACKERS: TrackerKind[] = ['github', 'gitlab', 'forgejo', 'azure', 'linear', 'jira', 'gitcafe', 'tanstack']
export const TRACKER_LABEL: Record<TrackerKind, string> = { github: 'GitHub', gitlab: 'GitLab', forgejo: 'Forgejo', azure: 'Azure DevOps', linear: 'Linear', jira: 'Jira Cloud', gitcafe: 'GitCafe', tanstack: 'TanStack Source' }

export interface Actor { login: string; name?: string }
export interface IssueState { category: 'open' | 'closed'; name: string; closeReason?: string }
export interface Label { name: string; color?: string }

/** Addresses one issue: `scope` is the tracker's own container (owner/repo, a team key, a Jira project key) and `key` the issue's id in it. */
export interface IssueRef { tracker: TrackerKind; host?: string; scope: string; key: string; accountId?: string }

export interface IssueSummary extends IssueRef {
  host: string
  displayKey: string
  title: string
  url: string
  author: Actor | null
  state: IssueState
  createdAt: string
  updatedAt: string
  closedAt: string | null
  assignees: Actor[]
  labels: Label[]
  commentCount: number
}
export interface Reaction { content: string; count: number }
export interface IssueComment { id: string; author: Actor | null; body: string; createdAt: string; url: string | null; internal?: boolean; reactions?: Reaction[] }
export type EventKind = 'closed' | 'reopened' | 'labeled' | 'unlabeled' | 'assigned' | 'unassigned' | 'renamed' | 'referenced' | 'state-changed'
export interface IssueEvent { id: string; kind: EventKind; actor: Actor | null; createdAt: string; detail: string | null; url?: string }
export interface LinkedPr { repository: string; number: number; title: string; url: string; state: 'open' | 'merged' | 'closed'; isDraft: boolean; closesIssue: boolean }
export interface Caps { create: boolean; edit: boolean; comment: boolean; labels: boolean; assignees: boolean; linkedPullRequests: boolean; events: boolean; search: boolean; mentions: boolean; internalComments?: boolean; /** Reactions can be read and added on the issue and its comments. */ reactions?: boolean }
export interface IssueDetail extends IssueSummary {
  body: string
  caps: Caps
  /** Every state it can be in, the current one included, in the tracker's order. Empty = the state cannot be changed from here. */
  states: IssueState[]
  viewer: string | null
  comments: IssueComment[]
  events: IssueEvent[]
  linkedPullRequests: LinkedPr[]
  /** A new comment here is an internal note unless it is sent as a public reply (Jira Service Management). */
  commentAudiences?: boolean
  reactions?: Reaction[]
}

export type Involvement = 'all' | 'assigned' | 'authored' | 'mentioned'
export interface ListQuery { state: 'open' | 'closed' | 'all'; involvement: Involvement; q?: string; sort: 'updated' | 'created'; label?: string; assignee?: string }
export interface Patch { title?: string; body?: string; state?: string; addLabels?: string[]; removeLabels?: string[]; addAssignees?: string[]; removeAssignees?: string[] }
export interface NewIssue { title: string; body?: string; labels?: string[] }
export interface Options { labels: Label[]; people: string[] }

/** A saved Linear or Jira account. The token is sealed on disk and never leaves the server. */
export interface Account { id: string; kind: 'linear' | 'jira'; label: string; site?: string; email?: string; secret: string }
/** One place issues are read from: a repository, a Linear team, a Jira project. */
export interface Scope { id: string; tracker: TrackerKind; scope: string; host?: string; accountId?: string; title?: string }
export interface IssuesConfig { accounts: Account[]; scopes: Scope[] }
export const DEFAULT_CONFIG: IssuesConfig = { accounts: [], scopes: [] }

/** What a driver gets: the scope it reads and, for Linear and Jira, the account and its unsealed token. */
export interface Conn { scope: Scope; account?: Account; token?: string }

export interface Tracker {
  kind: TrackerKind
  caps: Caps
  list(c: Conn, q: ListQuery): Promise<IssueSummary[]>
  detail(c: Conn, key: string): Promise<IssueDetail>
  update(c: Conn, key: string, p: Patch): Promise<void>
  comment(c: Conn, key: string, body: string, audience?: 'internal' | 'public'): Promise<void>
  create(c: Conn, n: NewIssue): Promise<IssueSummary>
  options(c: Conn): Promise<Options>
  /** Add or remove the viewer's reaction on the issue (no commentId) or one of its comments. */
  react?(c: Conn, key: string, commentId: string | undefined, content: string, on: boolean): Promise<void>
  /** Who the credential belongs to (checked when an account is added). */
  viewer?(c: Conn): Promise<string>
}

export class IssueError extends Error { constructor(msg: string, readonly status = 503) { super(msg) } }
