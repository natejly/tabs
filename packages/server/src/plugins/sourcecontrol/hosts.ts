// Source control hosts that sign in with a token (T3 Settings > Source control & issues): which hosts exist, where their tokens may be sent, and the fixed endpoint templates a call may use.
// The templates are the only way a driver reaches a host: a Bot never passes a path, only ids that these patterns re-check.

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export const TOKEN_KINDS = ['github', 'gitlab', 'bitbucket', 'gitcafe', 'tanstack', 'origin'] as const
export type TokenKind = (typeof TOKEN_KINDS)[number]

const S = '[\\w.-]{1,100}' // one path segment: no slash, no percent, no query
const N = '\\d{1,10}'
const UUID = '(?:\\{|%7B)[0-9a-fA-F-]{36}(?:\\}|%7D)'
const t = (m: Method, re: string): [Method, RegExp] => [m, new RegExp(`^${re}$`)]

export interface HostDef {
  kind: TokenKind
  label: string
  /** The provider's own sign-in path, for the status line. */
  signIn: string
  /** Environment variables the server reads when nothing is saved (the third source). */
  env: string[]
  /** An environment variable passed to the provider's command line tool (gh, glab) when a token is saved. */
  cliEnv?: string
  /** Bitbucket Cloud signs in with an Atlassian email plus an API token as well as an access token. */
  email?: boolean
  /** Hosts a token may be sent to, and the API root of each. Absent = the kind has no REST driver here (its CLI carries the token). */
  rest?: { hosts: Record<string, string>; auth: 'bearer' | 'basic-or-bearer'; templates: [Method, RegExp][] }
  /** No real account here: labelled in Settings and in the PR. */
  unverified: boolean
}

const BB = `/repositories/${S}/${S}`
const GC = `/repos/${S}/${S}`
const TS = `/repos/${S}/${S}`
const OR = `/v1/origin/repos/${S}/${S}`

export const HOSTS: Record<TokenKind, HostDef> = {
  github: { kind: 'github', label: 'GitHub', signIn: 'gh auth login', env: ['GH_TOKEN'], cliEnv: 'GH_TOKEN', unverified: false },
  gitlab: { kind: 'gitlab', label: 'GitLab', signIn: 'glab auth login', env: ['GITLAB_TOKEN'], cliEnv: 'GITLAB_TOKEN', unverified: true },
  bitbucket: {
    kind: 'bitbucket', label: 'Bitbucket', signIn: 'an access token, or an Atlassian email and API token', env: ['TABS_BITBUCKET_ACCESS_TOKEN', 'TABS_BITBUCKET_EMAIL', 'TABS_BITBUCKET_API_TOKEN'], email: true, unverified: true,
    rest: {
      hosts: { 'api.bitbucket.org': 'https://api.bitbucket.org/2.0' }, auth: 'basic-or-bearer',
      templates: [
        t('GET', '/user'), t('GET', BB), t('GET', `${BB}/pullrequests`), t('POST', `${BB}/pullrequests`),
        t('GET', `${BB}/pullrequests/${N}`), t('PUT', `${BB}/pullrequests/${N}`),
        t('GET', `${BB}/pullrequests/${N}/(?:diff|diffstat|comments|statuses|commits|conflicts)`),
        t('POST', `${BB}/pullrequests/${N}/(?:comments|approve|request-changes|decline|merge)`),
        t('GET', `${BB}/pipelines`), t('POST', `${BB}/pipelines/`), t('GET', `${BB}/pipelines/${UUID}`), t('GET', `${BB}/pipelines/${UUID}/steps`), t('GET', `${BB}/pipelines/${UUID}/steps/${UUID}/log`),
      ],
    },
  },
  gitcafe: {
    kind: 'gitcafe', label: 'GitCafe', signIn: 'a git.cafe token, or `cafe auth login`', env: ['CAFE_TOKEN'], unverified: true,
    rest: {
      hosts: { 'git.cafe': 'https://git.cafe/api', 'staging.git.cafe': 'https://staging.git.cafe/api' }, auth: 'bearer',
      templates: [
        t('GET', '/auth/principal'), t('GET', GC), t('GET', `${GC}/pulls`), t('POST', `${GC}/pulls`), t('GET', `${GC}/pulls/${N}`), t('PATCH', `${GC}/pulls/${N}`),
        t('GET', `${GC}/pulls/${N}/(?:status|changes|diff-files|stack|comments)`), t('POST', `${GC}/pulls/${N}/(?:merge|ready|draft|close|reopen|reviews|comments/)`),
        t('POST', `${GC}/pulls/stacks/${N}/(?:land-through|restack)`),
        t('GET', `${GC}/commits/[0-9a-fA-F]{7,64}/checks`), t('GET', `${GC}/ci/github/checks/${N}/log`), t('POST', `${GC}/actions/runs/actwfrun_[A-Za-z0-9]{1,60}/rerun`),
        t('GET', `${GC}/issues/`), t('GET', `${GC}/issues/${N}`), t('GET', `${GC}/issues/${N}/comments/`), t('GET', `${GC}/labels`),
      ],
    },
  },
  tanstack: {
    kind: 'tanstack', label: 'TanStack Source', signIn: 'a TanStack Source token, or `src auth login --web`', env: ['SRC_TOKEN'], unverified: true,
    rest: {
      hosts: { 'source.tanstack.com': 'https://source.tanstack.com/api/v1' }, auth: 'bearer',
      templates: [
        t('GET', '/user'), t('GET', TS), t('GET', `${TS}/pulls`), t('POST', `${TS}/pulls`), t('GET', `${TS}/pulls/${N}`), t('PATCH', `${TS}/pulls/${N}`), t('PUT', `${TS}/pulls/${N}/merge`),
        t('GET', `${TS}/pulls/${N}/(?:checks|stack|files|diff|comments|commits)`), t('POST', `${TS}/pulls/${N}/(?:ready|update-branch|reviews)`),
        t('GET', `${TS}/check-runs`), t('GET', `${TS}/ci/runs`), t('GET', `${TS}/ci/runs/[\\w.-]{1,80}`), t('GET', `${TS}/ci/runs/[\\w.-]{1,80}/jobs/[\\w.-]{1,80}/logs`), t('POST', `${TS}/ci/runs/[\\w.-]{1,80}/rerun`),
        t('POST', `${TS}/issues/${N}/comments`),
        t('GET', `${TS}/issues`), t('POST', `${TS}/issues`), t('GET', `${TS}/issues/${N}`), t('PATCH', `${TS}/issues/${N}`), t('PUT', `${TS}/issues/${N}/(?:labels|assignees)`), t('GET', `${TS}/labels`),
      ],
    },
  },
  origin: {
    kind: 'origin', label: 'Cursor Origin', signIn: '`origin auth login`, or a token saved here', env: ['TABS_ORIGIN_TOKEN'], unverified: true,
    rest: {
      hosts: { 'api.cursor.com': 'https://api.cursor.com' }, auth: 'bearer',
      templates: [
        t('GET', OR), t('GET', `${OR}/pulls`), t('POST', `${OR}/pulls`), t('GET', `${OR}/pulls/${N}`), t('PATCH', `${OR}/pulls/${N}`),
        t('GET', `${OR}/pulls/${N}/(?:files|comments|reviews|commits)`), t('POST', `${OR}/pulls/${N}/(?:comments|reviews|merge)`),
        t('GET', `${OR}/commits/[0-9a-fA-F]{7,64}/check-runs`),
        t('PATCH', `${OR}/pulls/threads/[\\w.-]{1,100}`), // resolve or reopen a review thread
      ],
    },
  },
}

export const isKind = (k: unknown): k is TokenKind => typeof k === 'string' && Object.hasOwn(HOSTS, k)

/** The template a call matches, or undefined. The path must be plain: no dot segments, no encoded slash, dot or backslash (a uuid's braces may be encoded), no query. */
export function matchTemplate(kind: TokenKind, method: Method, path: string): string | undefined {
  const rest = HOSTS[kind].rest
  if (!rest || path.length > 400 || !path.startsWith('/') || /[?#\\\s]|\/\/|%(?:2e|2f|5c|00)/i.test(path.replace(/%7B|%7D/gi, '')) || path.split('/').some((s) => s === '.' || s === '..')) return undefined
  return rest.templates.find(([m, re]) => m === method && re.test(path))?.[1].source
}
