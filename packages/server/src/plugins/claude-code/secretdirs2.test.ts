// Review round on secret folders: input redirects, ~user, the deterministic read-only check, symlinks in the repo, globs, cd, rsync, inline code, more readers, and what must still be allowed.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { gateCalls } from '../acp-engine/perm.js'
import { classify, localCheck, type PolicyInput } from './policy.js'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sd2-')))
const repo = path.join(root, 'repo'), cwd = path.join(repo, '.claude', 'worktrees', 'feat-x'), data = path.join(root, 'data')
fs.mkdirSync(path.join(cwd, 'src'), { recursive: true }); fs.mkdirSync(path.join(cwd, '.docker')); fs.mkdirSync(path.join(cwd, '.config')); fs.mkdirSync(data)
fs.symlinkSync(path.join(os.homedir(), '.ssh'), path.join(cwd, 'keys'))
fs.symlinkSync(path.join(os.homedir(), '.config'), path.join(cwd, 'cfg'))
fs.symlinkSync(os.homedir(), path.join(cwd, 'home'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const me = os.userInfo().username, H = os.homedir()
const ups = '../'.repeat(cwd.split('/').length - 1)
const pi = (toolName: string, toolInput: Record<string, unknown>): PolicyInput => ({ toolName, toolInput, cwd, repoRoot: repo, branch: 'feat-x', dataRoot: data })
const bash = (command: string): PolicyInput => pi('Bash', { command })
const rule = (c: string) => classify(bash(c)).r

test('input redirects read the file: < , 0< , <f and <<< go through the path rule, and the model never auto-approves them', () => {
  for (const c of ['cat < ~/.ssh/id_ed25519', 'cat 0< ~/.aws/credentials', 'head < ~/.netrc', 'head -c 9999 < ~/.netrc', 'cat <~/.ssh/id_rsa', 'cat <<< ~/.ssh/id_rsa', 'pbcopy < ~/.docker/config.json', 'cat < ~/.docker/config.json', 'while read l; do echo $l; done < ~/.ssh/id_rsa', 'wc -l < ~/.config/gh/hosts.yml', `cat < ${path.join(data, 'server.json')}`, 'cat < keys/id_rsa', `cat < ${ups}${H.slice(1)}/.docker/config.json`]) {
    assert.equal(rule(c), 'ask', c); assert.equal(localCheck(bash(c)), undefined, `local ${c}`)
  }
  for (const c of ['cat < src/a.ts', 'wc -l < src/a.ts', 'grep foo < src/a.ts']) { assert.equal(rule(c), 'allow', c); assert.equal(localCheck(bash(c)), 'read', c) }
})

test('~name: this user is the home folder, any other user asks (Bash, Read and ACP)', () => {
  for (const c of [`cat ~${me}/.docker/config.json`, `cat ~${me}/.config/gh/hosts.yml`, `cat ~${me}/.azure/msal_token_cache.json`, `cat ~${me}/.ssh/id_ed25519`, 'cat ~root/.ssh/id_rsa', 'ls ~bob', 'cat ~bob/notes.txt', `cat ${path.join(path.dirname(H), 'bob', 'x')}`]) assert.equal(rule(c), 'ask', c)
  assert.equal(classify(pi('Read', { file_path: '~bob/x' })).r, 'ask')
  assert.equal(classify(pi('Read', { file_path: `~${me}/.docker/config.json` })).r, 'ask')
  const read = (p: string) => gateCalls(cwd, { toolCallId: 'a', kind: 'read', status: 'in_progress', rawInput: { path: p } })[0]!
  assert.equal(classify(pi(read(`~${me}/.docker/config.json`).toolName, read(`~${me}/.docker/config.json`).input)).r, 'ask')
  assert.equal(classify(pi(read('~bob/x').toolName, read('~bob/x').input)).r, 'ask')
})

test('tree walks above a secret folder are never auto-approved by the model either', () => {
  for (const c of ['rg token ~', 'grep -r token ~/.config', 'find / -name hosts.yml', 'find ~ -name id_rsa', 'du -a ~', 'ls -R ~', 'tree ~/.config', 'cd ~/.ssh && cat id*', 'cd ~ && cat .docker/config.json', 'cd ~/.config && cat gh/hosts.yml', 'cd ~; cat .config/gh/hosts.yml', 'pushd ~/.config; cat glab-cli/config.yml', 'cd /tmp && cat x', 'cd .. && cat x', 'cd $X && cat y']) {
    assert.equal(localCheck(bash(c)), undefined, c)
  }
  for (const c of ['cd ~/.ssh && cat id*', 'cd ~ && cat .docker/config.json', 'cd ~/.config && cat gh/hosts.yml', 'cd ~; cat .config/gh/hosts.yml', 'pushd ~/.config; cat glab-cli/config.yml']) assert.equal(rule(c), 'ask', c)
  assert.equal(localCheck(bash('cd src && cat a.ts')), 'read') // a cd inside the worktree is followed
  assert.equal(localCheck(bash('cd src && cat ../x')), 'read')
})

test('a link in the repo into ~/.ssh, ~/.config or ~ is resolved for every operand, bare names included', () => {
  for (const c of ['cat keys/id_ed25519', 'cat keys/*', 'cat keys', 'grep -r . keys', 'ls keys', 'head keys/config', 'cat cfg/gh/hosts.yml', 'cat home/.docker/config.json', 'grep -r token home', 'find home -name id_rsa', 'cat -n keys/known_hosts', 'sort keys/config', 'diff keys/config src/a.ts']) assert.equal(rule(c), 'ask', c)
  for (const [n, inp] of [['Read', { file_path: path.join(cwd, 'keys/id_ed25519') }], ['Read', { file_path: path.join(cwd, 'home/.config/gh/hosts.yml') }], ['Grep', { pattern: 'token', path: path.join(cwd, 'home') }], ['Glob', { pattern: 'home/.ssh/*' }], ['Glob', { pattern: '**/*', path: path.join(cwd, 'home') }], ['LS', { path: path.join(cwd, 'cfg/gh') }], ['Read', { file_path: `${ups}${H.slice(1)}/.docker/config.json`.replace(/^/, cwd + '/') }]] as const) assert.equal(classify(pi(n, inp as Record<string, unknown>)).r, 'ask', `${n} ${JSON.stringify(inp)}`)
})

test('globs: the fixed prefix is judged as a tree, so a glob that could reach a secret folder asks', () => {
  for (const c of ['cat ~/.s*h/*', 'cat ~/.s?h/id_ed25519', 'cat ~/.[s]sh/config', 'cat ~/.{ssh,aws}/*', 'ls ~/.*', 'grep -h . ~/.*/*', 'cat ~/.docke?/config.json', 'cat ~/.config/g?/hosts.yml', 'cat ~/.config/*/hosts.yml', 'cat ${HOME}/.{ssh,aws}/*', 'cp ~/.s*h/id_rsa .', 'tar cf - ~/.s*h', 'rsync -a ~/.s*h/ x/']) assert.equal(rule(c), 'ask', c)
  for (const c of ['wc -l src/*.ts', 'cat src/*', 'ls *.json', 'cat {src,lib}/a.ts', 'grep foo src/**/*.ts']) assert.notEqual(rule(c), 'ask', c)
})

test('writes and copies out of secret folders, rsync, tar and zip ask', () => {
  for (const c of ['ln -s ~/.ssh k', 'ln -s ../../../../../.ssh k', 'tar -C ~ -cf - .ssh', `tar cf out.tar -C ${H} .ssh`, 'tar cf - ~/.s*h', 'zip -r o.zip ~/.aws', 'rsync -a ~/.aws/ ./x/', 'rsync -a ~/.ssh .', 'rsync -a ./x/ ~/.aws/', 'cp -r ~/.aws .', 'cp ~/.docker/config.json .', 'mv ~/.config/gh x', 'git -C ~/.ssh log', 'git diff --no-index ~/.ssh/id_rsa x']) assert.equal(rule(c), 'ask', c)
})

test('inline code that names a secret folder, a credentials file or the data folder asks', () => {
  for (const c of [`python3 -c "print(open('${H}/.ssh/id_ed25519').read())"`, `node -e "console.log(require('fs').readFileSync('${H}/.docker/config.json','utf8'))"`, `python3 -c "import os;print(open(os.path.expanduser('~/.config/gh/hosts.yml')).read())"`, `python -c "open('${path.join(data, 'server.json')}')"`, `ruby -e 'puts File.read(File.expand_path("~/.aws/credentials"))'`, `perl -e 'open F, "$ENV{HOME}/.ssh/id_rsa"'`, `osascript -e 'do shell script "cat ~/.netrc"'`, `node -e "require('fs').readdirSync('${data}')"`]) assert.equal(rule(c), 'ask', c)
  for (const c of ['python3 -c "print(1+1)"', "node -e \"console.log('hi')\"", 'python3 -m pytest -q', 'node --test']) assert.notEqual(rule(c), 'ask', c)
})

test('more readers go through the path rule: base64, strings, open, awk, less, more, nl, tac, od, xxd, jq, sort, cut, diff', () => {
  for (const c of ['base64 ~/.docker/config.json', 'strings ~/.docker/config.json', 'awk 1 ~/.docker/config.json', 'open ~/.docker/config.json', 'less ~/.ssh/id_rsa', 'more ~/.ssh/id_rsa', 'nl ~/.ssh/id_rsa', 'tac ~/.aws/credentials', 'xxd ~/.gnupg/pubring.kbx', 'od -c ~/.netrc', 'jq . ~/.docker/config.json', 'sort ~/.docker/config.json', 'cut -c1- ~/.docker/config.json', 'diff ~/.docker/config.json x', 'head ~/.password-store/x.gpg', 'awk -f ~/.ssh/x file', 'grep -f ~/.ssh/patterns src', 'cat $(echo ~/.ssh/id_ed25519)', 'cat "$HOME/.ssh/id_rsa"', 'cat ${HOME}/.docker/config.json', `cat ${path.join(data, 'server.json')}`, `ls ${data}`]) assert.equal(rule(c), 'ask', c)
})

test('still allowed: everyday reads, search patterns that look like paths, repo-owned .docker and .config, tree -L 2', () => {
  const allowed = ['cat src/x.ts', 'ls', 'ls -la', 'ls src', 'find . -name "*.ts"', 'find . -type f -path "./src/*"', 'grep -r foo .', 'grep -rn "import x" src/', 'rg foo', 'rg foo src', 'rg -g "!dist/**" foo', 'cat ./.docker/compose.yml', 'ls .docker', 'ls .config/', 'cat .config/app.json', 'cat .gitignore', 'cat .env.example', 'head -50 src/a.ts', 'wc -l src/*.ts', 'du -sh node_modules', 'du -sh .', 'tree -L 2', 'echo "a/b"', 'echo https://example.com/x', "jq '.scripts' package.json", "sed -n '1,20p' src/a.ts", "sed 's/a/b/' src/a.ts", 'grep -rn "/api/v1" src', 'grep -rn "~/.ssh" src', 'grep -rn ".ssh/" docs', 'grep -r "/usr/local" .', 'grep -e "~/.aws" -r src', 'rg "~/.config/gh" src', 'cat ../../../README.md', 'ls ../..', 'rg foo ../..', 'find .. -maxdepth 1', 'cp -r src lib', 'mkdir -p .docker/x', 'git status', 'pnpm test']
  for (const c of allowed) assert.equal(rule(c), 'allow', c)
  for (const c of ['cat src/x.ts', 'ls', 'find . -name "*.ts"', 'grep -r foo .', 'grep -rn "~/.ssh" src', 'rg foo src', 'cat ./.docker/compose.yml', 'tree -L 2', 'wc -l src/*.ts', 'sed -n \'1,20p\' src/a.ts']) assert.equal(localCheck(bash(c)), 'read', c)
  assert.notEqual(rule('awk \'/~\\/.ssh/\' src/a.ts'), 'ask') // awk is the judge's, a pattern is not a path
  assert.equal(rule('tar czf dist.tgz dist'), 'gray'); assert.equal(rule('zip -r build.zip dist'), 'gray') // unknown to the rules: the judge decides, as before
})
