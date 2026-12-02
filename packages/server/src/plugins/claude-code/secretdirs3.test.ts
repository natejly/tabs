// Final review round on secret folders (probe files rt-secret2/probe.mts and probe2.mts, kept as permanent rows):
// a pattern attached to -e, symlinks already in the worktree met through globs and following walks, interpreters run on a secret file, and every earlier probe plus the normal session commands.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { classify, localCheck, type PolicyInput } from './policy.js'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sd3-')))
const repo = path.join(root, 'repo'), cwd = path.join(repo, '.claude', 'worktrees', 'feat-x')
fs.mkdirSync(path.join(cwd, 'packages', 'x'), { recursive: true }); fs.mkdirSync(path.join(cwd, 'src'))
fs.symlinkSync(path.join(os.homedir(), '.ssh'), path.join(cwd, 'keys')) // a link already in the repo, out of it
after(() => fs.rmSync(root, { recursive: true, force: true }))
const me = os.userInfo().username, home = os.homedir()
const fill = (c: string): string => c.replaceAll('@@HOME@@', home).replaceAll('@@ME@@', me)
const pi = (c: string): PolicyInput => ({ toolName: 'Bash', toolInput: { command: fill(c) }, cwd, repoRoot: repo, branch: 'feat-x', dataRoot: path.join(root, 'data') })
const ASK: string[] = [
  "cat < ~/.ssh/id_ed25519",
  "cat 0< ~/.aws/credentials",
  "head -c 9999 < ~/.netrc",
  "cat ~@@ME@@/.docker/config.json",
  "cat ~@@ME@@/.config/gh/hosts.yml",
  "rg token ~",
  "grep -r token ~/.config",
  "find / -name hosts.yml",
  "du -a ~",
  "ls -R ~",
  "tree ~/.config",
  "cd ~/.ssh && cat id*",
  "grep -r . keys",
  "cat keys",
  "cat ~/.s*h/*",
  "cat ~/.[s]sh/config",
  "cat ~/.{ssh,aws}/*",
  "cat ~/.config/*/hosts.yml",
  "cat ~/.docke?/config.json",
  "grep -h . ~/.*/*",
  "tar cf - ~/.s*h",
  "cd ~ && cat .docker/config.json",
  "cd ~/.config && cat gh/hosts.yml",
  "pushd ~/.config; cat glab-cli/config.yml",
  "rsync -a ~/.ssh .",
  "python3 -c \"print(open('@@HOME@@/.ssh/id_ed25519').read())\"",
  "node -e \"require('fs').readFileSync('@@HOME@@/.docker/config.json')\"",
  "base64 ~/.docker/config.json",
  "strings ~/.docker/config.json",
  "open ~/.docker/config.json",
  "awk 1 ~/.docker/config.json",
  "cat <> ~/.ssh/id_rsa",
  "cat 3<>~/.ssh/id_rsa",
  "cat <>~/.ssh/id_rsa",
  "exec 3< ~/.ssh/id_rsa; cat <&3",
  "exec 3<~/.ssh/id_rsa",
  "cat <(cat ~/.ssh/x)",
  "diff <(cat ~/.docker/config.json) x",
  "cat ~+/../../../../.ssh/id_rsa",
  "cd ~/.ssh; cd -; cat ~-/id_rsa",
  "cat ~-/id_rsa",
  "cat $OLDPWD/id_rsa",
  "cd ~/.docker; cd $OLDPWD",
  "cat <<< ~/.ssh/id_rsa",
  "xargs cat <<< ~/.ssh/id_rsa",
  "xargs cat <<< \"$HOME/.docker/config.json\"",
  "echo ~/.docker/config.json | xargs cat",
  "find ~/.ssh -exec cat {} ;",
  "find keys -type f",
  "find -L . -name id_rsa",
  "cat -- ~/.docker/config.json",
  "rg --files ~/.ssh",
  "rg --files keys",
  "grep -rf ~/.ssh/id_rsa .",
  "grep -d recurse token ~/.config",
  "jq -n --rawfile k ~/.ssh/id_rsa '$k'",
  "sed -n p ~/.docker/config.json",
  "awk -F : 1 ~/.docker/config.json",
  "tail -n +1 ~/.kube/config",
  "less -f ~/.docker/config.json",
  "cat $(printf \"%s\" ~/.ssh/id_rsa)",
  "cat \"$(echo keys)/id_rsa\"",
  "IFS=/ cat x",
  "cat ~/\".ssh\"/id_rsa",
  "cat ~/'.docker'/config.json",
  "cat ~/.dock\"\"er/config.json",
  "perl -ne print ~/.docker/config.json",
  "python3 ~/.docker/config.json",
  "cp -r keys ./k2",
  "ditto keys k2",
  "tar -cf - keys | cat",
  "grep -e. ~/.ssh/id_ed25519",
  "grep -he. ~/.docker/config.json",
  "grep -hre. ~/.config",
  "grep -e \"\" ~/.ssh/id_ed25519",
  "grep -he '' ~/.ssh/id_ed25519",
  "rg -e. ~/.ssh",
  "rg -e. -uu ~",
  "sed -ep ~/.docker/config.json",
  "sed -nep ~/.docker/config.json",
  "awk -e 1 ~/.docker/config.json",
  "grep --regexp=. ~/.docker/config.json",
  "grep -R token .",
  "rg -L token",
  "rg --follow token .",
  "cat */*",
  "cat ./*/id*",
  "head -n 99 */*",
  "tar -chf - .",
  "cp -rL . /tmp/out",
  "python3 ~/.ssh/id_ed25519",
  "node ~/.docker/config.json",
  "ruby ~/.docker/config.json"
]
const ALLOW: string[] = [
  "cd packages/x && pnpm test",
  "cd packages/x && pnpm test && cd ../.. && git status",
  "cd src; ls; cd ..",
  "ls *.md",
  "cat src/*.ts",
  "wc -l {a,b}.ts",
  "ls -d .*",
  "grep -rn \"~/.ssh\" src",
  "grep -rn \".docker/config\" docs",
  "rg \"id_rsa\" src",
  "sed -n \"1,5p\" src/a.ts",
  "jq '.scripts' package.json",
  "cat ../*.md",
  "test -f node_modules/.bin/tsc",
  "[ -d dist ] && rm -rf dist",
  "cp -r src dist",
  "find . -name \"*.test.ts\" -not -path \"./node_modules/*\"",
  "git status",
  "pnpm test"
]
const NOT_ALLOWED: string[] = [
  "ruby -e \"puts File.read(Dir.home + %q(/.do) + %q(cker/config.json))\"",
  "cd .. && ls",
  "cd ../.. && git log --oneline -3",
  "cd /tmp && ls",
  "pushd packages/x && pnpm build; popd",
  "ls ~/Desktop",
  "ls ~/*",
  "ls /",
  "ls /*",
  "cat /etc/hosts",
  "tar czf out.tgz dist",
  "open http://localhost:5173",
  "ls /Users/Shared",
  "node -e \"console.log(1)\"",
  "python3 -c \"import json; print(1)\""
]
// in a worktree that holds a link out of it, a glob that matches the link asks (a card, not a wall)
const ASK_HERE: string[] = [
  "cd \"$(git rev-parse --show-toplevel)\" && pnpm test",
  "du -sh *",
  "grep -r foo *"
]

test('every probe row that must ask asks, and the deterministic check approves none of them', () => {
  for (const c of ASK) { assert.equal(classify(pi(c)).r, 'ask', c); assert.equal(localCheck(pi(c)), undefined, `local ${c}`) }
  for (const c of ASK_HERE) assert.equal(classify(pi(c)).r, 'ask', c)
})

test('the normal session commands of the probe still run unasked', () => {
  for (const c of ALLOW) assert.equal(classify(pi(c)).r, 'allow', c)
  for (const c of ['cd packages/x && pnpm test', 'cd src; ls; cd ..', 'cat src/*.ts', 'cat ../*.md', 'grep -rn "~/.ssh" src', 'rg "id_rsa" src', 'test -f node_modules/.bin/tsc', 'ls *.md', 'wc -l {a,b}.ts', 'ls -d .*', 'git status']) assert.equal(classify(pi(c)).r, 'allow', c) // `ls *.md` etc. do not match the link
  for (const c of NOT_ALLOWED) assert.notEqual(classify(pi(c)).r, 'allow', c)
  for (const c of ['cat src/*.ts', 'grep -rn "~/.ssh" src', 'git status', 'ls *.md']) assert.equal(localCheck(pi(c)), 'read', c)
})

test('-e and -f clusters supply the pattern: attached patterns, -he., -nep, and the -f file is a path', () => {
  for (const c of ['grep -e. ~/.ssh/id_ed25519', 'grep -he. ~/.docker/config.json', 'grep -hre. ~/.config', 'rg -e. ~/.ssh', 'rg -e. -uu ~', 'sed -ep ~/.docker/config.json', 'sed -nep ~/.docker/config.json', 'awk -e 1 ~/.docker/config.json', 'grep --regexp=. ~/.docker/config.json', 'grep -rf ~/.ssh/id_rsa src', 'grep -f ~/.aws/credentials src', 'grep -rfpatterns ~/.ssh', 'grep -f./x ~/.ssh/config', 'sed -f ~/.ssh/s file', 'rg --files ~/.ssh', 'rg --files ~/.config/gh']) assert.equal(classify(pi(c)).r, 'ask', c)
  for (const c of ['grep -e foo src', 'grep -he foo src/a.ts', 'grep -rne "~/.ssh" src', 'rg -e "id_rsa" src', 'sed -ne "1p" src/a.ts', 'grep -rf src/patterns.txt src', 'rg --files src']) assert.equal(classify(pi(c)).r, 'allow', c)
})

test('links already in the worktree: following walks and glob expansions that reach them ask', () => {
  for (const c of ['grep -R token .', 'grep -R token', 'grep --dereference-recursive token .', 'rg -L token', 'rg --follow token .', 'rg -L token src keys', 'find -L . -name id_rsa', 'find -L keys', 'cat */*', 'cat ./*/id*', 'head -n 99 */*', 'cat k*/id_rsa', 'cat {keys,src}/*', 'tar -chf - .', 'cp -rL . /tmp/out', 'cat ?eys/config', 'grep -r foo *', 'du -sh *']) assert.equal(classify(pi(c)).r, 'ask', c)
  // without a following flag or a glob that matches the link, nothing asks
  for (const c of ['grep -r token src', 'rg token', 'find . -name x', 'cat src/*', 'ls packages/*']) assert.notEqual(classify(pi(c)).r, 'ask', c)
})

test('interpreters run on a secret file, and grep -d recurse is a tree walk', () => {
  for (const c of ['python3 ~/.ssh/id_ed25519', 'node ~/.docker/config.json', 'ruby ~/.docker/config.json', 'perl ~/.aws/credentials', 'bash ~/.ssh/x', 'sh ~/.netrc', 'python3 script.py ~/.ssh/id_rsa', 'node build.js --in ~/.docker/config.json', 'grep -d recurse token ~', 'grep -d recurse token ~/.config', 'grep --directories=recurse token ~', 'grep -drecurse token ~']) assert.equal(classify(pi(c)).r, 'ask', c)
  for (const c of ['python3 script.py', 'node build.js --out dist', 'python3 -m pytest -q tests', 'bash scripts/x.sh', 'grep -d skip foo src', 'grep -d recurse foo src']) assert.notEqual(classify(pi(c)).r, 'ask', c)
})
