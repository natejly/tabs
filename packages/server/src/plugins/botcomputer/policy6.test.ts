import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { real } from '../claude-code/realpath.js'
import { homeOf } from './home.js'
import { classify, type Autonomy } from './policy.js'
import { saveSettings, settingsOf } from './state.js'
import botcomputer from './index.js'

// QF-A round 6: the strings are data for classify(); nothing here is run.
function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'full' })
  const home = homeOf(m.ctx, bot.id)
  fs.mkdirSync(home, { recursive: true })
  const botsDir = real(path.join(m.ctx.cfg.dataRoot, 'bots'))
  const v = (command: string, autonomy: Autonomy = 'full') => classify({ ctx: m.ctx, agentId: bot.id, command, cwd: home, autonomy, tainted: false, gitBranch: () => 'bot/x' })
  return { ...m, v, botsDir }
}

test('policy: git global options with values never hide the subcommand', () => {
  const s = setup()
  try {
    for (const c of ['git -c user.name=x push origin main', 'git -C sub push origin main', 'git -C . push --force', 'git -c x=y push --force origin x', 'git --git-dir x push origin main', 'git --work-tree x push origin main', 'git --namespace x push origin main', 'git --config-env a=b push origin main', 'git -c a=b -C d push --force'])
      assert.equal(s.v(c).v, 'queue', c)
    for (const c of ['git -c alias.p=push p origin main', "git -c alias.x='!sudo ls' x", 'git -c core.fsmonitor=x status', 'git -c core.pager=x log', 'git -c core.editor=x commit', 'git -c core.hooksPath=hooks status', 'git -c core.sshCommand=x fetch'])
      assert.equal(s.v(c).v, 'queue', c)
    assert.equal(s.v('git -c user.name=x status').v, 'run')
    assert.equal(s.v('git -C sub log').v, 'run')
  } finally { s.cleanup() }
})

test('policy: xargs replace string as the program, brace words and g-prefixed programs', () => {
  const s = setup()
  try {
    for (const c of ['echo rm | xargs -I{} {} -rf ~', "printf 'rm\\n' | xargs -I@ @ -rf ~", "echo rm | xargs -I{} sh -c '{} -rf ~'", 'echo git | xargs -I{} {} push -f', '{rm,-rf,x}', '{sudo,ls}'])
      assert.notEqual(s.v(c).v, 'run', c)
    for (const c of ['gsudo ls', 'gdd of=/dev/disk2', 'grm -rf /var/x', 'gfind /var -delete'])
      assert.notEqual(s.v(c).v, 'run', c)
    assert.equal(s.v('gsudo ls').v, 'deny')
  } finally { s.cleanup() }
})

test('policy: interpreters fed from input or given code in any spelling', () => {
  const s = setup()
  try {
    for (const c of ["python3 -c'import shutil;shutil.rmtree(1)'", "perl -e'unlink q(x)'", "perl -pe'unlink q(x)' f", "node -e'require(1).rmSync(2)'", "python3 <<< 'import shutil'", "echo 'import shutil' | python3", "python3 - <<'EOF'", "echo x | node", "echo x | ruby", "deno eval 'Deno.removeSync(1)'", "python3 -c 'eval(1)'", "python3 -c 'print(\"\\x73\")'", "pwsh -Command 'Remove-Item x'", "ash -c 'ls'", "nu -c 'ls'", "xonsh -c 'ls'"])
      assert.notEqual(s.v(c).v, 'run', c)
    assert.equal(s.v("python3 -c 'print(1)'").v, 'run')
    assert.equal(s.v('python3 tool.py').v, 'run')
  } finally { s.cleanup() }
})

test('policy: a path in any spelling is checked against the sandbox', () => {
  const s = setup()
  try {
    const other = path.join(s.botsDir, 'other-bot', 'secret')
    for (const c of [`dd if=${other}`, `dd if=${other} of=out`, `git -C${s.botsDir} status`, `tar -C${s.botsDir} -xf a.tar`, `cp -t${s.botsDir} f`, `sort -o${s.botsDir}/f a`, `curl -o${s.botsDir}/f x`, `ls -I${s.botsDir}`, `ls --ignore=${s.botsDir}`, 'ls $HOME/../other-bot/secret', 'ls ${HOME}/../other-bot/secret', 'cat "$HOME"/../other-bot/secret', 'cat $HOME/..'])
      assert.equal(s.v(c).v, 'deny', c)
    for (const c of [`ls {${s.botsDir},x}`, 'ls {a,b}'])
      assert.equal(s.v(c).v, 'queue', c)
    assert.equal(s.v('ls $HOME/x').v, 'run')
    assert.equal(s.v('dd if=in of=out').v, 'run')
  } finally { s.cleanup() }
})

test('policy: report mode denies every writing or program-running form of the read programs', () => {
  const s = setup()
  try {
    for (const c of ['sed --in-place s/a/b/ f', "sed 'w f' a", "sed '1e touch f' a", "sed -n 's/a/b/w f' a", 'sed -e "w f" a', 'sed -i s/a/b/ f', 'sed -f x a', 'awk \'BEGIN{system ("touch f")}\'', 'awk \'{print | "tee f"}\'', "awk '{print > \"f\"}'", 'find . -fls f', 'find . -okdir ls {} +', 'find . -fprint f', 'sort -o f a', 'sort --output=f a', 'sort -no f a', 'uniq in out', 'tree -o f', 'rg --pre sh x', 'rg --pre=sh x', 'git log --output=f', 'git branch new', 'git branch -d x', 'git tag v1', 'git tag -d v1', 'git remote add x y', 'git remote remove x', 'git stash', 'git stash drop', 'git -c core.pager=x log', 'git diff --output=f', 'date -s x'])
      assert.equal(s.v(c, 'report').v, 'deny', c)
    for (const c of ['sed -n 1,5p f', 'sed s/a/b/ f', "sed -n '3,5p' f", 'awk \'{print $1}\' f', 'find . -name x', 'sort a', 'sort -n a', 'uniq a', 'tree', 'rg x', 'git log', 'git branch', 'git branch --list', 'git branch -a', 'git tag', 'git tag -l', 'git remote -v', 'git remote show origin', 'git stash list', 'git status', 'date'])
      assert.equal(s.v(c, 'report').v, 'run', c)
  } finally { s.cleanup() }
})
