import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { DEFAULT_MODEL, REMOVED_THEMES } from '@boathouse/protocol'
import { loadConfig } from './config.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { kvGet, MIGRATIONS, openDb } from './db.js'
import { OPENAI_CHEAP, OPENAI_DEFAULT } from './providers/models.js'
import { FakeClaude } from './testutil.js'
import { oldDataRoot } from './dataupgrade.fixture.js'

const boot = async (root: string): Promise<Ctx> => { const c = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, root), plugins: [], slotDefaults: { retrieval: 'keyword' } as never }); await recover(c); return c } // recover() is where the boot-time model migrations run
const stop = (c: Ctx, root: string) => { c.tasks.stop(); c.plugins.stop(); c.scheduler.stop(); c.db.close(); fs.rmSync(root, { recursive: true, force: true }) }

test('upgrade: a 12.x data root boots, backs up first, passes integrity, and keeps rows', async () => {
  const { root } = oldDataRoot()
  const c = await boot(root)
  try {
    assert.equal(c.db.pragma('user_version', { simple: true }), MIGRATIONS.length)
    assert.equal(c.db.pragma('integrity_check', { simple: true }), 'ok')
    assert.ok(fs.readdirSync(path.join(root, 'backups')).some((n) => /^server-pre-v\d+-.*\.db$/.test(n)), 'pre-migration backup taken')
    assert.equal(kvGet(c.db, 'owner.name'), 'fixture-owner')
    assert.ok(c.agents.list().length >= 5, 'every old Bot survives')
  } finally { stop(c, root) }
})

test('upgrade: every removed theme id (and system) collapses to light or dark, once', async () => {
  const light = ['cream', 'solarized-light', 'catppuccin-latte']
  for (const theme of [...REMOVED_THEMES.filter((t) => t !== 'system'), 'light', 'dark']) {
    const { root } = oldDataRoot({ theme })
    const c = await boot(root)
    try { assert.equal(c.settings.get().theme, light.includes(theme) || theme === 'light' ? 'light' : 'dark', theme) } finally { stop(c, root) }
  }
  const { root } = oldDataRoot({ theme: 'system' })
  const c = await boot(root)
  try { assert.ok(['light', 'dark'].includes(c.settings.get().theme), 'system becomes a concrete theme') } finally { stop(c, root) }
})

test('upgrade: chosen models survive; unlisted OpenAI ids move to the OpenAI default; nothing is silently re-picked', async () => {
  const cases: [Record<string, unknown>, string, string][] = [
    [{}, 'claude-cli:claude-sonnet-4-5', 'claude-cli:claude-haiku-4-5'], // bare id and anthropic: ids read as the Claude plan (API keys are gone); an explicit Haiku pick stays
    [{ model: 'anthropic:claude-sonnet-5-5' }, 'claude-cli:claude-sonnet-5-5', 'claude-cli:claude-haiku-4-5'], // the old default stays Sonnet; it is not bumped to the new Opus default
    [{ model: 'openai:gpt-5.4', reviewerModel: 'openai:gpt-5.4-mini' }, 'openai:gpt-5.4', OPENAI_CHEAP], // still-listed main kept; old small reviewer -> background default
    [{ model: 'openai:gpt-4o', reviewerModel: 'openai:gpt-4o-mini' }, OPENAI_DEFAULT, OPENAI_CHEAP],
    [{ model: undefined, reviewerModel: undefined }, DEFAULT_MODEL, 'auto'], // unset = Automatic
    [{ model: 'anthropic:claude-opus-5-5' }, DEFAULT_MODEL, 'claude-cli:claude-haiku-4-5'], // the last default moves to the new one, once
  ]
  for (const [over, main, reviewer] of cases) {
    const { root } = oldDataRoot(over)
    const c = await boot(root)
    try {
      const s = c.settings.get()
      assert.equal(s.model, main, JSON.stringify(over))
      assert.equal(s.reviewerModel, reviewer, JSON.stringify(over))
    } finally { stop(c, root) }
  }
})

test('upgrade: Opus 5.5 picked again after the move to 5.6 stays picked', async () => {
  const { root } = oldDataRoot({ model: 'claude-cli:claude-opus-5-5' })
  const a = await boot(root)
  try { assert.equal(a.settings.get().model, DEFAULT_MODEL); a.settings.put({ model: 'claude-cli:claude-opus-5-5' }, 'owner') } finally { a.tasks.stop(); a.plugins.stop(); a.scheduler.stop(); a.db.close() }
  const b = await boot(root)
  try { assert.equal(b.settings.get().model, 'claude-cli:claude-opus-5-5') } finally { stop(b, root) }
})

test('upgrade: Skip permissions survives boot; nobody gains Skip; Bot levels that are not Skip stay', async () => {
  const o = oldDataRoot()
  const c = await boot(o.root)
  try {
    for (const id of [o.main, o.skipBot]) assert.equal(c.agents.get(id)!.skipPermissions, true, `${id} keeps Skip: only the owner turns it off`)
    assert.equal(c.agents.get(o.careful)!.autonomy, 'careful')
    assert.equal(c.agents.get(o.plainAct)!.autonomy, 'high')
    assert.equal(c.agents.get(o.plainAct)!.skipPermissions, undefined, 'a high level alone never becomes Skip')
    assert.equal(c.agents.get(o.withSkipAndCareful)!.skipPermissions, true)
    assert.equal(c.agents.get(o.withSkipAndCareful)!.autonomy, 'careful', 'the explicit level beside a Skip flag is kept')
    assert.equal(c.agents.list().filter((a) => a.skipPermissions).length, 3)
  } finally { stop(c, o.root) }
})

test('upgrade: a plan that grew two cards keeps both; the next update lands on the newest card only', async () => {
  const { FakeClaude: F, text, toolUse } = await import('./testutil.js')
  const o = oldDataRoot()
  const claude = new F([[toolUse('p', 'todo_write', { todos: [{ id: 's1', content: 'one', status: 'completed' }, { id: 's2', content: 'two', status: 'completed' }, { id: 's3', content: 'three', status: 'completed' }] })], [text('done')]])
  const c = createCtx({ claude, cfg: loadConfig({}, o.root), plugins: [], slotDefaults: { retrieval: 'keyword' } as never })
  try {
    const cards = () => [...c.tx.page('main', undefined, 200, 's-old-main')].filter((e) => e.body.kind === 'plan')
    assert.equal(cards().length, 2)
    c.agents.update('main', { currentSessionId: 's-old-main' } as never)
    c.settings.put({ autonomyOverride: true, assistant: { decide: false } }, 'owner')
    await c.loop.sendPrompt({ agentId: 'main', messageId: 'u1', text: 'carry on', initiator: 'user' })
    await c.loop.idle('main')
    const after = cards().map((e) => e.body.kind === 'plan' ? e.body.todos.map((t) => t.status) : [])
    assert.equal(after.length, 2, 'no third card')
    assert.deepEqual(after[0], ['completed', 'in_progress', 'pending'], 'the stale first card is untouched')
    assert.deepEqual(after[1], ['completed', 'completed', 'completed'], 'the live card took the update')
  } finally { stop(c, o.root) }
})
