import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import { agentForTurn } from '../../turnhooks.js'
import { PRODUCT_PROMPT, PRODUCT_PROMPT_NO_BOX } from '../../prompt.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec } from './fakesdk.js'
import claudeCode from './index.js'
import { DEFAULT_CONFIG, saveConfig, sessions, type Rec } from './store.js'

const SEVEN = ['code', 'code_control', 'code_terminal', 'terminal_read', 'code_status', 'code_pr', 'request_link_machine']

function setup(repos = true) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  if (repos) saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: '/tmp/gp3-repo', base: 'main' }] })
  const main = ctx.agents.ensureMain()
  const bot = ctx.agents.update(main.id, { plugins: ['core'] }) as Agent // coding off
  const put = (over: Partial<Rec>): Rec => { const r = newRec(bot.id, '/tmp/gp3-repo', over); sessions(ctx).put(r); return r }
  const names = (a: Agent): string[] => [...buildSnapshot(ctx, a, { all: true }).owner.keys()].filter((n) => SEVEN.includes(n))
  return { ctx, cleanup, bot, put, names }
}

test('a Bot without coding sees none of the seven coding tools; with the plugin it sees all', () => {
  const { ctx, cleanup, bot, names } = setup()
  assert.deepEqual(names(bot), [])
  const on = ctx.agents.update(bot.id, { plugins: ['core', 'claude-code'] }) as Agent
  assert.deepEqual(names(on).sort(), [...SEVEN].sort())
  cleanup()
})

test('a Bot that takes part in a live session gets the tools for the turn; the stored Bot is unchanged', () => {
  const { ctx, cleanup, bot, put, names } = setup()
  put({ live: true, state: 'running', bots: [bot.id] })
  const turn = agentForTurn(ctx, bot, 'chat-1')
  assert.deepEqual(names(turn).sort(), [...SEVEN].sort())
  assert.deepEqual(ctx.agents.get(bot.id)!.plugins, ['core'])
  cleanup()
})

test('an owner session with no participant, a discarded one and a settled one do not turn coding on', () => {
  const { ctx, cleanup, bot, put, names } = setup()
  put({ live: true, state: 'running', bots: [], origin: 'user' })
  put({ live: true, state: 'running', bots: [bot.id], discardedAt: 1 })
  put({ live: false, state: 'stopped', phase: 'stopped', bots: [bot.id] })
  put({ live: false, state: 'idle', phase: 'done', bots: [bot.id] })
  assert.deepEqual(names(agentForTurn(ctx, bot, 'chat-1')), [])
  cleanup()
})

test('a ready session (not live) still counts as open', () => {
  const { ctx, cleanup, bot, put, names } = setup()
  put({ live: false, state: 'idle', phase: 'ready', bots: [bot.id] })
  assert.ok(names(agentForTurn(ctx, bot, 'chat-1')).includes('code_status'))
  cleanup()
})

test('none of the seven tools has a when (they would join the eager suffix)', () => {
  for (const d of claudeCode.tools) assert.equal((d as { when?: unknown }).when, undefined, d.name)
  assert.deepEqual(claudeCode.tools.map((t) => t.name).sort(), [...SEVEN].sort())
})

test('code_pr is refused without a git-backed session and passes with one', () => {
  const { ctx, cleanup, bot, put } = setup()
  const def = claudeCode.tools.find((d) => d.name === 'code_pr')!
  const other = claudeCode.tools.find((d) => d.name === 'code')!
  const t = { agent: bot } as never
  const deny = (d: typeof def): string | undefined => claudeCode.denyTool!(ctx, t, d)
  assert.match(deny(def) ?? '', /needs a coding session in a git folder/)
  assert.equal(deny(other), undefined)
  put({ scratch: true, bots: [bot.id] })
  assert.match(deny(def) ?? '', /git folder/)
  put({ bots: [bot.id], discardedAt: 5 })
  assert.match(deny(def) ?? '', /git folder/)
  put({ bots: [bot.id] })
  assert.equal(deny(def), undefined)
  cleanup()
})

test('the base prompt names no coding', () => {
  for (const p of [PRODUCT_PROMPT, PRODUCT_PROMPT_NO_BOX]) for (const w of ['Claude Code', 'code_pr', 'pull request', 'coding session', 'multi-file coding']) assert.ok(!p.includes(w), w)
})

test('a Bot with coding gets the guide with the coding rule and the corrected start sentence', async () => {
  const { ctx, cleanup, bot } = setup()
  const on = ctx.agents.update(bot.id, { plugins: ['core', 'claude-code'] }) as Agent
  const text = JSON.stringify(await buildSystem(ctx, on, buildSnapshot(ctx, on)))
  assert.match(text, /only for real multi-file coding/)
  assert.match(text, /Coding pane/)
  assert.ok(!text.includes('never starts one by hand'))
  const off = JSON.stringify(await buildSystem(ctx, bot, buildSnapshot(ctx, bot)))
  assert.ok(!off.includes('multi-file coding'))
  cleanup()
})

test('the one-line hint shows only with coding off, a repo and the plugin not turned off', async () => {
  const ask = async (x: ReturnType<typeof setup>, a: Agent, has: boolean): Promise<string | undefined> => { const r = await claudeCode.context!(x.ctx, a, () => has); return [r].flat().filter(Boolean).join(' ') || undefined }
  const x = setup()
  assert.equal(claudeCode.ambient, true)
  assert.match((await ask(x, x.bot, false)) ?? '', /Coding is off for you\. The owner has repos \(1\)/)
  assert.ok(!/Coding is off/.test((await ask(x, x.bot, true)) ?? ''))
  const on = x.ctx.agents.update(x.bot.id, { plugins: ['core', 'claude-code'] }) as Agent
  assert.equal(await ask(x, on, false), undefined)
  x.ctx.settings.put({ disabledPlugins: ['claude-code'] }, 'owner')
  assert.equal(await ask(x, x.bot, false), undefined)
  x.cleanup()
  const y = setup(false)
  assert.equal(await ask(y, y.bot, false), undefined)
  y.cleanup()
})
