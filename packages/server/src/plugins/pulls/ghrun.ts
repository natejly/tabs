// The only gh invocations the Pull requests page can make. Owner presses only: routes.ts checks the owner, and a worker's Bash never reaches this list.
import { env } from '../claude-code/gh.js'
import { cliEnvFor } from '../sourcecontrol/tokens.js'
import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'

export const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/
const REPO = /^[\w.-]+\/[\w.-]+$/
type Pat = string | ((a: string) => boolean)
const url: Pat = (a) => PR_URL.test(a)
const re = (r: RegExp): Pat => (a) => r.test(a)
const METHODS = ['--merge', '--squash', '--rebase']
const method: Pat = (a) => METHODS.includes(a)
const text = (max: number): Pat => (a) => a.length > 0 && a.length <= max && !a.includes('\0')
const LINES = (xs: string[]): string => xs.join(' ')

export const SEARCH_Q = LINES(['query($q:String!){viewer{login} search(query:$q,type:ISSUE,first:50){nodes{... on PullRequest{',
  'number title url state isDraft updatedAt createdAt additions deletions changedFiles reviewDecision mergeable author{login} repository{nameWithOwner}',
  'labels(first:10){nodes{name}} reviewRequests(first:10){nodes{requestedReviewer{... on User{login} ... on Team{name}}}}',
  'commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}}'])
export const DETAIL_FIELDS = 'id,number,title,url,state,isDraft,body,labels,reviewRequests,reviews,comments,commits,statusCheckRollup,mergeable,mergeStateStatus,reviewDecision,headRefName,headRefOid,baseRefName,author,autoMergeRequest,updatedAt,files,additions,deletions,isCrossRepository,maintainerCanModify,reactionGroups'
export const PREVIEW_FIELDS = 'number,title,url,state,isDraft,author,updatedAt,reviewDecision,statusCheckRollup,additions,deletions'
export const Q = {
  autoStack: 'mutation($id:ID!,$m:PullRequestMergeMethod!,$oid:GitObjectID){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:$m,expectedHeadOid:$oid,includeStack:true}){clientMutationId}}',
  revert: 'mutation($id:ID!){revertPullRequest(input:{pullRequestId:$id}){pullRequest{id}}}',
  dequeue: 'mutation($id:ID!){dequeuePullRequest(input:{id:$id}){clientMutationId}}',
  react: 'mutation($id:ID!,$c:ReactionContent!){addReaction(input:{subjectId:$id,content:$c}){reaction{content}}}',
  unreact: 'mutation($id:ID!,$c:ReactionContent!){removeReaction(input:{subjectId:$id,content:$c}){reaction{content}}}',
  resolve: 'mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id}}}',
  unresolve: 'mutation($id:ID!){unresolveReviewThread(input:{threadId:$id}){thread{id}}}',
  reply: 'mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{id}}}',
  editReview: 'mutation($id:ID!,$body:String!){updatePullRequestReviewComment(input:{pullRequestReviewCommentId:$id,body:$body}){pullRequestReviewComment{id}}}',
  editComment: 'mutation($id:ID!,$body:String!){updateIssueComment(input:{id:$id,body:$body}){issueComment{id}}}',
}
/** The message GitHub would write for a merge or squash commit, and the head it was built from (Remove agent credits). */
export const MERGE_MSG_Q = 'query($owner:String!,$name:String!,$number:Int!,$method:PullRequestMergeMethod!){repository(owner:$owner,name:$name){pullRequest(number:$number){isMergeQueueEnabled headRefOid viewerMergeBodyText(mergeType:$method)}}}'
export const THREADS_Q = LINES(['query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){id headRefOid',
  'reviewThreads(first:100){nodes{id isResolved isOutdated path line startLine originalLine diffSide viewerCanResolve viewerCanUnresolve',
  'comments(first:50){nodes{id author{login} body createdAt url viewerCanUpdate pullRequestReview{state}}}}}}}}'])
export const REVIEW_MUTATION = /^query=mutation\{addPullRequestReview\(input:\{pullRequestId:"[\w=+/-]{1,120}",event:(APPROVE|REQUEST_CHANGES|COMMENT),/
export const REACTIONS = ['THUMBS_UP', 'THUMBS_DOWN', 'LAUGH', 'HOORAY', 'CONFUSED', 'HEART', 'ROCKET', 'EYES']

const idArg = re(/^id=[\w=+/-]{1,120}$/)
const gql = (query: string, ...rest: Pat[]): Pat[] => ['api', 'graphql', '-f', `query=${query}`, ...rest.flatMap((r) => ['-f', r])]
const SHAPES: Pat[][] = [
  gql(SEARCH_Q, re(/^q=[\w:@ ./-]{1,300}$/)) as Pat[],
  ['pr', 'view', url, '--json', DETAIL_FIELDS], ['pr', 'view', url, '--json', PREVIEW_FIELDS],
  ...[false, true].flatMap((del) => [false, true].map((auto): Pat[] => ['pr', 'merge', url, ...(auto ? ['--auto'] : []), method, ...(del ? ['--delete-branch'] : [])])),
  ...[false, true].flatMap((del) => [false, true].map((auto): Pat[] => ['pr', 'merge', url, ...(auto ? ['--auto'] : []), method, '--match-head-commit', re(/^[0-9a-f]{7,64}$/), ...(del ? ['--delete-branch'] : [])])), // pinned to the head the owner read
  ['pr', 'merge', url, '--disable-auto'],
  ['api', 'graphql', '-f', `query=${MERGE_MSG_Q}`, '-f', re(/^owner=[\w.-]+$/), '-f', re(/^name=[\w.-]+$/), '-F', re(/^number=\d{1,9}$/), '-f', (a) => a === 'method=MERGE' || a === 'method=SQUASH'],
  ...['--merge', '--squash'].flatMap((m) => [false, true].flatMap((auto) => [false, true].map((del): Pat[] => ['pr', 'merge', url, ...(auto ? ['--auto'] : []), m, '--body', text(60_000), '--match-head-commit', re(/^[0-9a-f]{7,64}$/), ...(del ? ['--delete-branch'] : [])]))),
  ['pr', 'ready', url], ['pr', 'ready', url, '--undo'], ['pr', 'update-branch', url], ['pr', 'update-branch', url, '--rebase'],
  ['pr', 'close', url], ['pr', 'close', url, '--comment', text(20_000)], ['pr', 'reopen', url], ['pr', 'reopen', url, '--comment', text(20_000)],
  ['pr', 'edit', url, '--title', text(300)], ['pr', 'edit', url, '--body', (a) => a.length <= 60_000],
  ...['--add-label', '--remove-label', '--add-reviewer', '--remove-reviewer'].map((f) => ['pr', 'edit', url, f, text(100)] as Pat[]),
  ['label', 'list', '-R', re(REPO), '--json', 'name,color', '--limit', '100'],
  ['api', re(/^repos\/[\w.-]+\/[\w.-]+\/assignees\?per_page=100$/)], ['api', re(/^orgs\/[\w.-]+\/teams\?per_page=100$/)],
  ['api', '-X', 'PATCH', re(/^repos\/[\w.-]+\/[\w.-]+\/pulls\/\d+$/), '-F', (a) => a === 'maintainer_can_modify=true' || a === 'maintainer_can_modify=false'],
  ['api', '-X', 'DELETE', re(/^repos\/[\w.-]+\/[\w.-]+\/git\/refs\/heads\/(?!.*\.\.)[\w./-]{1,200}$/)],
  ['api', re(/^repos\/[\w.-]+\/[\w.-]+\/actions\/runs\?head_sha=[0-9a-f]{7,64}&status=action_required$/)],
  ['api', '-X', 'POST', re(/^repos\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d{1,15}\/approve$/)],
  gql(Q.revert, idArg), gql(Q.dequeue, idArg),
  ...[Q.react, Q.unreact].map((q) => gql(q, idArg, (a) => REACTIONS.includes(a.replace(/^c=/, '')) && a.startsWith('c='))),
  ['api', re(/^repos\/[\w.-]+\/[\w.-]+\/pulls\/\d+\/artifacts\?per_page=5&page=\d{1,3}(&commit_oid=[0-9a-f]{7,64})?$/)], // the artifacts attached to a revision (PR artifacts tab)
  ['pr', 'diff', url],
  // Stacked pull requests (P109): read the stack, merge it through a layer, poll the merge, arm auto-merge for it.
  ['api', re(/^repos\/[\w.-]+\/[\w.-]+\/stacks\?pull_request=\d{1,9}$/)],
  ['api', '-X', 'PUT', re(/^repos\/[\w.-]+\/[\w.-]+\/pulls\/\d{1,9}\/merge-async$/), '-f', (a) => ['merge', 'squash', 'rebase'].some((m) => a === `merge_method=${m}`), '-f', 'merge_action=default', '-f', re(/^sha=[0-9a-f]{7,64}$/)],
  ['api', re(/^repos\/[\w.-]+\/[\w.-]+\/pulls\/\d{1,9}\/merge-async\/[\w-]{1,80}$/)],
  gql(Q.autoStack, idArg, re(/^m=(MERGE|SQUASH|REBASE)$/), re(/^oid=[0-9a-f]{7,64}$/)),
  ['api', '-H', 'Accept: application/vnd.github.diff', re(/^repos\/[\w.-]+\/[\w.-]+\/commits\/[0-9a-f]{7,64}$/)], // one commit of the pull request
  ['api', re(/^repos\/[\w.-]+\/[\w.-]+\/pulls\/\d+\/files\?per_page=100&page=\d{1,2}$/)], // the file list, when GitHub refuses the whole diff as too large ['pr', 'view', url, '--json', 'headRefOid'],
  ['api', 'graphql', '-f', `query=${THREADS_Q}`, '-f', re(/^owner=[\w.-]+$/), '-f', re(/^name=[\w.-]+$/), '-F', re(/^number=\d{1,9}$/)],
  gql(Q.resolve, idArg), gql(Q.unresolve, idArg),
  gql(Q.reply, idArg, (a) => a.startsWith('body=') && a.length <= 60_000), gql(Q.editReview, idArg, (a) => a.startsWith('body=') && a.length <= 60_000),
  ['api', 'graphql', '-f', (a) => REVIEW_MUTATION.test(a) && a.length <= 400_000],
  gql(Q.editComment, idArg, (a) => a.startsWith('body=') && a.length <= 60_000),
] as Pat[][]
export const ghAllowed = (a: string[]): boolean => SHAPES.some((p) => p.length === a.length && p.every((x, i) => (typeof x === 'string' ? x === a[i] : x(a[i]!))))

export type Mode = 'off' | 'read' | 'act'
export interface PullsConfig { mergeMethod: 'merge' | 'squash' | 'rebase'; repoMethods: Record<string, 'merge' | 'squash' | 'rebase'>; machineId: string; mode: Mode }
export const DEFAULT_CONFIG: PullsConfig = { mergeMethod: 'squash', repoMethods: {}, machineId: '', mode: 'off' }
const KEY = 'pulls.config'
export function getConfig(ctx: Ctx): PullsConfig {
  try { return { ...DEFAULT_CONFIG, ...(JSON.parse(kvGet(ctx.db, KEY) ?? '{}') as Partial<PullsConfig>) } } catch { return DEFAULT_CONFIG }
}
export const setConfig = (ctx: Ctx, c: PullsConfig): void => kvSet(ctx.db, KEY, JSON.stringify(c))

/** Run one allowed gh call here, or on the paired computer chosen in Settings (reads when mode is read or act, writes when act; credentials stay on that computer). */
export async function run(ctx: Ctx, args: string[], write = false, timeout = 30_000): Promise<string> {
  if (!ghAllowed(args)) throw new HttpError(400, `gh ${args.join(' ').slice(0, 100)} is not allowed`)
  const c = getConfig(ctx)
  const { isServerMachine, remoteExec, shq } = await import('../claude-code/machines.js') // lazy: machines.ts pulls the whole plugin graph in
  if (c.mode !== 'off' && c.machineId && !isServerMachine(ctx, c.machineId) && (!write || c.mode === 'act')) {
    const r = await remoteExec(ctx, c.machineId, ['env', 'GH_PROMPT_DISABLED=1', 'gh', ...args].map(shq).join(' '))
    if (r.exitCode) throw new HttpError(503, `gh exited ${r.exitCode} on that computer`)
    return r.stdout
  }
  return String((await env.execFile('gh', args, { timeout, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', ...(await cliEnvFor('github')) } })).stdout)
}
