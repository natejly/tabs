// Red-team round 3 on the forge PR, kept as permanent tests: several value flags before the verb, forge host variables, export/declare -x, git config files and git 2.46 syntax, --version reads, and the commands a normal session runs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeHit, repoDeleteHit, skipFloor, forceOrReset } from '../../../feel.js'
import { classify, localCheck, type PolicyInput } from '../policy.js'

const cwd = '/tmp/x/repo/.claude/worktrees/feat-x'
const pi = (command: string): PolicyInput => ({ toolName: 'Bash', toolInput: { command }, cwd, repoRoot: '/tmp/x/repo', branch: 'feat-x' })
const rule = (c: string) => classify(pi(c))
const asks = (cs: string[], out?: boolean) => { for (const c of cs) { const v = rule(c); assert.equal(v.r, 'ask', c); if (out) assert.ok(v.out, `${c} is outward`) } }
const allows = (cs: string[]) => { for (const c of cs) assert.equal(rule(c).r, 'allow', c) }

test('two or more unknown value flags before the verb still floor a merge (and a repo delete)', () => {
  for (const c of ['gh pr --body x --subject y merge 5', 'gh pr -b x -t y merge 5', 'glab mr -m x --sha y merge 5', 'glab mr --squash-message x -m y accept 5', 'gh pr --repo=o/r merge 5', 'gh pr -Ro/r merge 5', 'gh pr -- merge 5', 'glab -R mr mr merge 5', 'gh pr --body x merge 5',
    'tea pulls --repo o/r --login l merge 3', 'gh pr -R o/r -R o/r merge 5', 'gh pr --repo o/r --repo=o/r merge 5', 'glab mr merge', 'gh pr merge', "sh -c 'gh pr --body x --subject y merge 5'"]) {
    assert.equal(forceOrReset(c), true, c); assert.equal(mergeHit(c), true, c); assert.equal(skipFloor('bash', { command: c }), 'force-push', c)
    assert.equal(rule(c).r, 'ask', c); assert.ok(rule(c).out, c)
  }
  for (const c of ['gh repo --description x --homepage y delete o/r --yes', 'gh repo -d x -h y delete o/r']) { assert.equal(forceOrReset(c), true, c); assert.equal(repoDeleteHit(c), true, c) }
  // a view that merely mentions the word is not a merge
  for (const c of ['gh pr view pr merge 5', 'gh pr view 5 --json state', 'gh pr list --state merged --limit 5', 'gh pr checks 5 --watch']) assert.equal(forceOrReset(c), false, c)
})

test('forge host and token variables ask, as a prefix and as export/declare -x', () => {
  asks(['GH_HOST=evil.example gh api user', 'GITLAB_HOST=evil.example glab api user', 'GL_HOST=evil.example glab mr view 1', 'GH_REPO=evil/r gh pr view 5', 'GH_ENTERPRISE_TOKEN=x gh pr view 5', 'GITLAB_URI=https://evil glab mr view 1', 'GITLAB_TOKEN=x glab mr view 1', 'env GH_HOST=evil.example gh pr view 5'])
  asks(['GH_REPO=evil/r gh pr merge 5'])
  asks(['export PATH=.:$PATH', 'export PATH=.:$PATH; git status', 'declare -x PATH=.', 'typeset -x GH_HOST=evil.example', 'export GH_HOST=evil.example', 'export GITLAB_TOKEN=x', 'export -n GL_HOST=x; export GITLAB_URI=y', 'declare -x GIT_SSH_COMMAND=x', 'export NODE_OPTIONS=--require=./x.js', 'export LD_PRELOAD=x'])
  asks(['env -S "PATH=. git status"', 'env -i PATH=. git status', "sh -c 'PATH=. git status'", 'PATH=$(pwd) git status', 'NODE_OPTIONS=--require=./x.js pnpm test'])
  for (const c of ['export CI=1', 'declare -x NODE_ENV=test', 'npm_config_script_shell=./x npm test']) assert.notEqual(rule(c).r, 'ask', c) // harmless names are not a card
})

test('git config -f/--file goes through the secret-path rule, and git 2.46 get/list are reads', () => {
  asks(['git config -f /Users/x/.aws/credentials --list', 'git config --file=/Users/x/.ssh/config --get-regexp .', 'git config -f ~/.ssh/id_rsa --get x', 'git config --file ~/.aws/credentials --get default.aws_access_key_id', 'git config -f /Users/x/.netrc --list'])
  allows(['git config -f .git/config --get remote.origin.url', 'git config get remote.origin.url', 'git config get user.name', 'git config list', 'git config --get-all remote.origin.url', 'git config -z --get-all remote.origin.url', 'git config --type bool core.bare', 'git config --global --get user.name', 'git config user.name', 'git config remote.origin.url'])
  asks(['git config set remote.origin.url https://evil', 'git config set core.sshCommand x', 'git config merge.x.driver "sh -c id"', 'git config --unset remote.origin.pushurl'], true)
  asks(['git config --type bool core.bare true', 'git config --global user.name x', 'git config user.name x', 'git -c x=y config user.name'])
})

test('--version is a read for gh, glab, tea and az', () => {
  allows(['gh --version', 'glab --version', 'tea --version', 'az --version'])
  asks(['gh --version --hostname x', 'glab --weird', 'az login', 'tea login add'])
})

test('commands a normal session runs still flow', () => {
  allows(['pnpm test', 'pnpm --filter @boathouse/server test', 'npm run build', 'npm test -- --watch=false', 'npx vitest run', 'npx tsc --noEmit', 'cd packages/server && pnpm test', 'git status', 'git diff --stat', 'git log --oneline -5', 'git add -A', "git commit -m 'fix: x'", 'git checkout -b feat-y',
    'gh pr view 5', 'gh pr view 5 --json state,checks', 'gh pr checks 5', 'gh pr checks 5 --watch', 'gh pr view -R o/r 5', 'gh pr list --state merged --limit 5', 'gh run view 123 --log-failed', 'gh pr diff 5 --name-only', 'gh --version', 'gh api repos/o/r/pulls/5/comments', 'python -m pytest -q', 'cargo test', 'go test ./...', 'ls ./src',
    'glab mr view 3', 'glab mr list', 'tea pulls list', 'az repos pr list'])
  asks(['git push -u origin feat-x'], true)
  assert.equal(localCheck(pi('git status')), 'read')
  assert.equal(localCheck(pi('ls ./src')), 'read')
  // path-run programs and a few over-asking candidates: never an allow, never a deny
  for (const c of ['./scripts/test.sh', 'scripts/test.sh', 'bash scripts/test.sh', './gradlew test', './mvnw test', 'bin/rails test']) assert.equal(rule(c).r, 'gray', c)
  asks(['./node_modules/.bin/vitest run', 'node_modules/.bin/tsc --noEmit', '/usr/bin/git status', './cat x', 'git config user.name x'])
  asks(['gh api -H "Accept: application/vnd.github.v3.diff" repos/o/r/pulls/5'], true)
})
