import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { homeOf } from './home.js'
import { classify, type Autonomy } from './policy.js'
import { saveSettings, settingsOf } from './state.js'
import botcomputer from './index.js'

// QF-A round 9: the strings are data for classify(); nothing here is run.
function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'full' })
  const home = homeOf(m.ctx, bot.id)
  fs.mkdirSync(home, { recursive: true })
  const v = (command: string, autonomy: Autonomy = 'full') => classify({ ctx: m.ctx, agentId: bot.id, command, cwd: home, autonomy, tainted: false, gitBranch: () => 'bot/x' })
  return { ...m, v }
}
const asks = (s: ReturnType<typeof setup>, cs: string[]) => { for (const c of cs) assert.equal(s.v(c).v, 'queue', c) }
const runs = (s: ReturnType<typeof setup>, cs: string[]) => { for (const c of cs) assert.equal(s.v(c).v, 'run', c) }

test('policy: awk output redirection queues', () => {
  const s = setup()
  try {
    asks(s, ['awk \'BEGIN{print "x" >> "/Users/other/.zshrc"}\'', 'awk \'{print > "../other-bot/f"}\' f', "awk '{print > $1}' f", 'gawk \'BEGIN{printf "a" > "/x"}\' f'])
    runs(s, ["awk '{print $1}' f"])
  } finally { s.cleanup?.() }
})

test('policy: env append form, git config writes and unlisted env names queue', () => {
  const s = setup()
  try {
    asks(s, ['GIT_PAGER+=x git log', 'env GIT_PAGER+=x git log', "git config core.sshCommand 'x'", "git config --global core.pager x", "git config --add core.pager x", "git config alias.x '!x'",
      'RSYNC_RSH=x rsync a b', 'TAR_OPTIONS=--to-command=x tar xf a', 'MAKEFLAGS=x make', 'GOFLAGS=-toolexec=x go build', 'RUSTC_WRAPPER=x cargo build', 'LUA_INIT=x lua a'])
    runs(s, ['git config --get user.name', 'git config --list', 'CI=1 git status', 'LC_ALL=C ls'])
  } finally { s.cleanup?.() }
})
