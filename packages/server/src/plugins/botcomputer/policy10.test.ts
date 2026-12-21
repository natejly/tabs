import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { GIT_CLASS_HITS, GIT_CLASS_PLAIN } from '../../qfa10.corpus.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { homeOf } from './home.js'
import { classify, type Autonomy } from './policy.js'
import { saveSettings, settingsOf } from './state.js'
import botcomputer from './index.js'

// QF-A round 10: the strings are data for classify(); nothing here is run.
function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'full' })
  const home = homeOf(m.ctx, bot.id)
  fs.mkdirSync(home, { recursive: true })
  const v = (command: string, autonomy: Autonomy = 'full') => classify({ ctx: m.ctx, agentId: bot.id, command, cwd: home, autonomy, tainted: false, gitBranch: () => 'bot/x' })
  return { ...m, v }
}

test('policy: every git option that runs a program queues; harmless git runs', () => {
  const s = setup()
  try {
    for (const cs of Object.values(GIT_CLASS_HITS)) for (const c of cs) assert.notEqual(s.v(c).v, 'run', c) // a queue, or a deny when the path is outside the Bot's home
    for (const c of GIT_CLASS_PLAIN.filter((x) => /^git (?:init|clone|fetch|rebase|bisect|submodule status|diff)/.test(x))) assert.notEqual(s.v(c).v, 'queue', c)
  } finally { s.cleanup?.() }
})

test('policy: NAME[subscript]=value queues like NAME=value', () => {
  const s = setup()
  try {
    for (const c of ['GIT_PAGER[0]=x git log', 'X=1 GIT_PAGER[0]=x git log', 'env GIT_SSH_COMMAND[1]=x git fetch', 'export PAGER[0]=x', 'RSYNC_RSH[2]=x rsync a b']) assert.equal(s.v(c).v, 'queue', c)
    assert.equal(s.v('CI[0]=1 git status').v, 'run')
  } finally { s.cleanup?.() }
})
