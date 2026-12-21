import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { homeOf } from './home.js'
import { classify, type Autonomy } from './policy.js'
import { saveSettings, settingsOf } from './state.js'
import botcomputer from './index.js'

// QF-A round 8: the strings are data for classify(); nothing here is run.
function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'full' })
  const home = homeOf(m.ctx, bot.id)
  fs.mkdirSync(home, { recursive: true })
  const v = (command: string, autonomy: Autonomy = 'full') => classify({ ctx: m.ctx, agentId: bot.id, command, cwd: home, autonomy, tainted: false, gitBranch: () => 'bot/x' })
  return { ...m, v }
}

const asks = (s: ReturnType<typeof setup>, cs: string[], report = true) => {
  for (const c of cs) {
    assert.equal(s.v(c).v, 'queue', c)
    if (report) assert.equal(s.v(c, 'report').v, 'deny', `report: ${c}`)
  }
}

test('policy: git subcommands that run a command queue (deny in report)', () => {
  const s = setup()
  try {
    asks(s, ["git rebase --exec 'rm -rf ~' main", "git rebase -x 'x' main", "git bisect run sh -c 'x'", "git submodule foreach 'x'", "git difftool -x 'x'", "git difftool --extcmd='x'", "git filter-branch --tree-filter 'x' HEAD", "git fetch --upload-pack 'x' origin"])
    assert.equal(s.v('git rebase main').v, 'run')
  } finally { s.cleanup?.() }
})

test('policy: an environment assignment that runs a program queues (deny in report)', () => {
  const s = setup()
  try {
    asks(s, [
      "GIT_SSH_COMMAND='x' git fetch origin", "GIT_PAGER='x' git log", "GIT_EDITOR='x' git commit", "GIT_EXTERNAL_DIFF='x' git diff", "GIT_ASKPASS='x' git fetch", "PAGER='x' git log", "env GIT_SSH_COMMAND='x' git fetch",
      "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.pager GIT_CONFIG_VALUE_0='x' git log", 'LD_PRELOAD=/tmp/x ls', 'BASH_ENV=/tmp/x ls', "NODE_OPTIONS='--require x' node a.js", 'export GIT_PAGER=x',
    ])
    for (const c of ['GIT_TERMINAL_PROMPT=0 git fetch origin', 'GIT_EDITOR=true git status', 'PAGER=cat git log', 'FOO=1 ls']) assert.notEqual(s.v(c).v, 'queue', c)
  } finally { s.cleanup?.() }
})

test('policy: sed and awk programs with flag values or brackets are judged, in full and report mode', () => {
  const s = setup()
  try {
    asks(s, [
      "sed -l 5 'e x' f", "sed -ne'e x' f", "sed 's/[/]/x/e' f", "sed '1~2e x' f", "sed '\\,x,e x' f", "sed -e 'e\\' -e 'x' f",
      'gawk -l ordchr \'BEGIN{system("x")}\'', 'gawk -i x \'BEGIN{system("x")}\'', 'gawk -mr 5 \'BEGIN{system("x")}\'', 'gawk -W x \'BEGIN{system("x")}\'',
    ])
    for (const c of ["sed -n '1p' f", "sed 's/e/E/' f", "awk '{print $1}' f"]) assert.equal(s.v(c).v, 'run', c)
  } finally { s.cleanup?.() }
})
