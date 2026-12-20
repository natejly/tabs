// Check a pull request out into a coding session (T3 git-review-47): a PR address, `#42`, `42` or a pasted `gh pr checkout 42`.
// Same-repo PRs track origin/<head>; fork PRs get a head remote named after the fork's owner and track that. The session record links the PR.
import { HttpError } from '../../util.js'
import { CHECKOUT_FIELDS, gh } from './gh.js'
import { BRANCH_NAME, git } from './git.js'
import { detectForge, parseRemote } from './forge/detect.js'

export interface PrCheckout { number: number; url: string; title: string; branch: string; startRef: string; /** The fork's remote, when the PR came from one. */ remote?: string }

const URL_RE = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/
/** The text a person pastes: an address, `#42`, `42`, or `gh pr checkout 42 [-R owner/repo]`. Undefined when it names no pull request. */
export function parsePrInput(raw: string): { ref: string; repo?: string } | undefined {
  const t = raw.trim().replace(/^gh\s+pr\s+checkout\s+/, '')
  const u = URL_RE.exec(t)
  if (u) return { ref: `https://github.com/${u[1]}/pull/${u[2]}`, repo: u[1]!.toLowerCase() }
  const m = /^#?(\d{1,9})(?:\s+(?:-R|--repo)[\s=](?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+))?$/.exec(t)
  return m ? { ref: m[1]!, ...(m[2] ? { repo: m[2].toLowerCase() } : {}) } : undefined
}

type J = { number?: number; url?: string; title?: string; headRefName?: string; headRefOid?: string; isCrossRepository?: boolean; headRepositoryOwner?: { login?: string }; headRepository?: { name?: string } }

/** Fetch the PR's head and name the branch the worktree (or current folder) will use. Nothing is checked out here. */
export async function preparePr(repoPath: string, input: string): Promise<PrCheckout> {
  const p = parsePrInput(input)
  if (!p) throw new HttpError(400, 'That is not a pull request. Paste its address, #42 or gh pr checkout 42.')
  const origin = parseRemote((await git(repoPath, ['remote', 'get-url', 'origin']).catch(() => '')).trim())
  if (!origin || detectForge(origin) !== 'github') throw new HttpError(400, 'Checking out a pull request needs a GitHub origin on this folder.')
  if (p.repo && origin.path.replace(/^\//, '').toLowerCase() !== p.repo) throw new HttpError(400, `This folder's origin is ${origin.path.replace(/^\//, '')}, not ${p.repo}. Pick the folder for that repository.`)
  let j: J
  try { j = JSON.parse(await gh(['pr', 'view', p.ref, '--json', CHECKOUT_FIELDS], repoPath, 30_000)) as J } catch (e) { throw new HttpError(503, `Could not read that pull request: ${String((e as { stderr?: unknown }).stderr ?? (e as Error).message).split('\n')[0]!.slice(0, 160)}`) }
  const head = j.headRefName ?? ''
  if (typeof j.number !== 'number' || typeof j.url !== 'string' || !head || !/^(?!-)[\w./-]+$/.test(head)) throw new HttpError(503, 'gh returned something unexpected for that pull request')
  const sha = (r: string) => git(repoPath, ['rev-parse', '-q', '--verify', r]).then((x) => x.trim() || undefined, () => undefined)
  const owner = j.headRepositoryOwner?.login ?? ''
  const fork = !!j.isCrossRepository && /^[\w.-]{1,39}$/.test(owner) && /^[\w.-]+$/.test(j.headRepository?.name ?? '')
  let remote: string | undefined
  let startRef: string | undefined
  if (fork) {
    remote = owner
    await git(repoPath, ['remote', 'add', owner, `https://github.com/${owner}/${j.headRepository!.name}.git`]).catch(() => {}) // already there is fine
    if (await git(repoPath, ['fetch', owner, head], { timeout: 60_000 }).then(() => true, () => false)) startRef = (await sha(`${owner}/${head}`)) ? `${owner}/${head}` : undefined
  } else if (await git(repoPath, ['fetch', 'origin', head], { timeout: 60_000 }).then(() => true, () => false)) startRef = (await sha(`origin/${head}`)) ? `origin/${head}` : undefined
  if (!startRef) { // a deleted or unreachable head branch: GitHub keeps the PR's head under pull/<n>/head
    await git(repoPath, ['fetch', 'origin', `pull/${j.number}/head`], { timeout: 60_000 }).catch((e) => { throw new HttpError(503, `Could not fetch the pull request: ${String(e instanceof Error ? e.message : e).slice(0, 160)}`) })
    startRef = await sha('FETCH_HEAD')
    remote = undefined
    if (!startRef) throw new HttpError(503, 'Could not fetch the pull request head')
  }
  const want = fork ? `${owner}-${head}` : head
  const taken = !!(await sha(`refs/heads/${want}`))
  const branch = [want, `pr-${j.number}-${head}`, `pr-${j.number}`].find((b, i) => BRANCH_NAME.test(b) && b.length <= 120 && !(i === 0 && taken) && (i > 0 || /^[\w.-]+(\/[\w.-]+)*$/.test(b)))!
  return { number: j.number, url: j.url, title: String(j.title ?? '').slice(0, 200), branch, startRef, ...(remote ? { remote } : {}) }
}
