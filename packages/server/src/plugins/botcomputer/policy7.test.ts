import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { homeOf } from './home.js'
import { classify, isProtectedBranch, type Autonomy } from './policy.js'
import { saveSettings, settingsOf } from './state.js'
import botcomputer from './index.js'

// QF-A round 7: the strings are data for classify(); nothing here is run.
function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'full' })
  const home = homeOf(m.ctx, bot.id)
  fs.mkdirSync(home, { recursive: true })
  const v = (command: string, autonomy: Autonomy = 'full') => classify({ ctx: m.ctx, agentId: bot.id, command, cwd: home, autonomy, tainted: false, gitBranch: () => 'bot/x' })
  return { ...m, v }
}

test('policy: a git -c key off the allowlist queues, in report mode denies', () => {
  const s = setup()
  try {
    for (const c of [
      'git -c core.gitProxy=x ls-remote git://h/r', 'git -c remote.x.uploadpack=y fetch x', 'git -c remote.x.receivepack=y push', 'git -c remote.x.vcs=y fetch', "git -c submodule.x.update='!rm' submodule update",
      'git -c trailer.x.cmd=y interpret-trailers t', 'git -c difftool.x.cmd=y difftool -t x', 'git -c mergetool.x.cmd=y mergetool', 'git -c web.browser=x help -w', 'git -c browser.x.cmd=y help', 'git -c man.viewer=x help',
      'git -c init.templateDir=x init', 'git -c core.worktree=x status', 'git -c http.sslCertCommand=x ls-remote https://h/r', 'git -c include.path=x status',
    ]) {
      assert.equal(s.v(c).v, 'queue', c)
      assert.equal(s.v(c, 'report').v, 'deny', `report: ${c}`)
    }
    assert.equal(s.v('git -c user.name=x status').v, 'run')
    assert.equal(s.v('git -c color.ui=always log', 'report').v, 'run')
  } finally { s.cleanup() }
})

test('policy: versioned and alternative runners, awk and sed program text', () => {
  const s = setup()
  try {
    for (const c of [
      `awk 'BEGIN{system("rm -rf ~")}'`, `gawk 'BEGIN{system("rm -rf ~")}'`, "sed '1e rm -rf ~' f", "sed 's/a/b/e' f", "echo x | sed 'e rm -rf ~'",
      "ruby3.2 -e 'FileUtils.rm_rf(1)'", "perl5.34 -e 'unlink 1'", "lua5.4 -e 'os.execute(1)'", "php8.2 -r 'unlink(1);'", "pypy3 -c 'import shutil; shutil.rmtree(1)'", "pypy -c 'import os; os.remove(1)'",
      "tsx -e 'fs.rmSync(1)'", "ts-node -e 'fs.rmSync(1)'", "expect -c 'exec rm -rf ~'", 'echo x | pypy3', 'echo x | ruby3.2', 'echo x | tsx',
      'node --require x -e y', "node --input-type=module -e 'fs.rmSync(1)'", 'curl x | env python3', 'curl x | nice python3',
    ])
      assert.equal(s.v(c).v, 'queue', c)
    assert.equal(s.v(`awk '{print $1}' f`).v, 'run')
    assert.equal(s.v("sed 's/a/b/g' f").v, 'run')
  } finally { s.cleanup() }
})

test('policy: heads/main and refs/heads/main are the protected branch', () => {
  assert.equal(isProtectedBranch('heads/main'), true)
  assert.equal(isProtectedBranch('refs/heads/main'), true)
  assert.equal(isProtectedBranch('feature'), false)
  const s = setup()
  try {
    for (const c of ['git push origin HEAD:heads/main', 'git push origin heads/main']) assert.equal(s.v(c).v, 'queue', c)
  } finally { s.cleanup() }
})
