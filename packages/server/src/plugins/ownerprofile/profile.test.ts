import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mem, OWNER } from '../optmem/optmem.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import profilePlugin from './index.js'
import { emptyProfile, profileBlock, readProfile, replaceInProfile } from './profile.js'

const tool = profilePlugin.tools.find((t) => t.name === 'profile_replace')!
const run = (ctx: ReturnType<typeof makeCtx>['ctx'], a: string, input: Record<string, unknown>, o: { tainted?: boolean; source?: 'user' | 'routine'; sources?: string[]; chat?: string[]; isChild?: boolean } = {}) => {
  const turn = { quiet: true, tainted: !!o.tainted, sources: new Set(o.sources ?? []), ...(o.chat ? { chat: new Set(o.chat) } : {}), source: o.source ?? 'user' }
  return tool.run(input, { ctx, t: { agent: ctx.agents.get(a)! }, turn, source: turn.source, isChild: !!o.isChild } as never)
}
const blocks = async (ctx: ReturnType<typeof makeCtx>['ctx'], a: string, child = false) =>
  (await buildSystem(ctx, ctx.agents.get(a)!, buildSnapshot(ctx, ctx.agents.get(a)!, child ? { child: true } : {})))
    .map((b) => b.text)
    .filter((t) => !/^(Not connected|Enabled but not connected)/.test(t))

test('replaceInProfile edits one field in place', () => {
  const named = replaceInProfile(emptyProfile(), 'name', '', '  Ada  ')
  assert.equal(named.name, 'Ada')
  const people = replaceInProfile(named, 'people', '', 'Ada (partner)')
  assert.equal(replaceInProfile(people, 'people', 'Ada', 'Ada Lovelace').people, 'Ada Lovelace (partner)')
  assert.throws(() => replaceInProfile(people, 'people', 'nope', 'x'), /not in people/)
  assert.throws(() => replaceInProfile({ ...people, people: 'Ada and Ada' }, 'people', 'Ada', 'x'), /2 times/)
  assert.throws(() => replaceInProfile(named, 'name', '', 'x'), /empty but name is not/)
  assert.throws(() => replaceInProfile(named, 'name', 'Ada', 'A\nB'), /one line/)
  assert.throws(() => replaceInProfile(emptyProfile(), 'name', '', 'x'.repeat(81)), /limit 80/)
  assert.throws(() => replaceInProfile(emptyProfile(), 'nope' as 'name', '', 'x'), /field/)
})

test('profileBlock is omitted until a field is set, then lists every field', () => {
  assert.equal(profileBlock(emptyProfile()), undefined)
  const b = profileBlock({ name: 'Ada', location: '', people: 'Sam\nJo', preferences: 'terse' })!
  assert.match(b, /^Owner profile/)
  assert.match(b, /Name: Ada/)
  assert.match(b, /Location: \n/)
  assert.match(b, /People:\nSam\nJo/)
  assert.match(b, /Preferences: terse/)
})

test('profile_replace persists, refuses an untrusted turn, and the block sits before OptMem', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    assert.ok(ctx.agents.get(a)!.plugins!.includes('ownerprofile'))
    assert.equal(await run(ctx, a, { field: 'name', old: '', new: 'Ada Lovelace' }), 'Updated name.')
    assert.equal(await run(ctx, a, { field: 'location', old: '', new: 'Lisbon' }), 'Updated location.')
    assert.equal(readProfile(ctx.db).name, 'Ada Lovelace')
    assert.equal(await run(ctx, a, { field: 'name', old: 'Ada', new: 'Ada L.' }), 'Updated name.')
    assert.equal(readProfile(ctx.db).name, 'Ada L. Lovelace')
    const before = readProfile(ctx.db)
    assert.match(await run(ctx, a, { field: 'preferences', old: '', new: 'terse' }, { tainted: true }), /only be edited/)
    assert.match(await run(ctx, a, { field: 'preferences', old: '', new: 'terse' }, { sources: ['web'] }), /only be edited/)
    assert.match(await run(ctx, a, { field: 'preferences', old: '', new: 'terse' }, { chat: ['web'] }), /only be edited/) // the turn after an untrusted read
    assert.match(await run(ctx, a, { field: 'preferences', old: '', new: 'terse' }, { source: 'routine' }), /only be edited/)
    assert.match(await run(ctx, a, { field: 'preferences', old: '', new: 'terse' }, { isChild: true }), /only be edited/)
    assert.deepEqual(readProfile(ctx.db), before)

    mem(ctx).append(OWNER, 'shared fact', 'owner', 0, a)
    mem(ctx).append(a, 'bot fact')
    const text = await blocks(ctx, a)
    const i = text.findIndex((b) => b.startsWith('Owner profile'))
    assert.ok(i > 1, 'profile is its own block after the persona')
    assert.match(text[i]!, /Name: Ada L\. Lovelace/)
    assert.match(text[i + 1]!, /shared by all Bots/)
    assert.match(text[i + 2]!, /Your memory, oldest first/)
    assert.doesNotMatch((await blocks(ctx, a, true)).join('\n'), /Ada L\. Lovelace/)
    const names = buildSnapshot(ctx, ctx.agents.get(a)!, { child: true }).params.map((p) => (p as { name?: string }).name)
    assert.ok(!names.includes('profile_replace'))

    ctx.agents.update(a, { plugins: ['core', 'memory'] })
    assert.ok(!(await blocks(ctx, a)).some((b) => b.startsWith('Owner profile')))
  } finally { cleanup() }
})

test('a Bot kept to itself cannot change or erase the profile, and says what to do instead', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.create({ name: 'Alone' }).id
    await run(ctx, a, { field: 'people', old: '', new: 'Sister: Eve' })
    ctx.agents.update(a, { pauseBotMessages: true })
    for (const input of [{ field: 'people', old: 'Sister: Eve', new: '' }, { field: 'name', old: '', new: 'Mallory' }]) assert.match(await run(ctx, a, input), /^Not saved: the owner lets you read.*memory_note without a scope/)
    assert.deepEqual(readProfile(ctx.db), { ...emptyProfile(), people: 'Sister: Eve' })
    ctx.agents.update(a, { pauseBotMessages: false })
    assert.equal(await run(ctx, a, { field: 'people', old: 'Eve', new: 'Eva' }), 'Updated people.')
  } finally { cleanup() }
})

test('migrate adds ownerprofile once', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    ctx.agents.update(a, { plugins: ['core', 'memory'] })
    profilePlugin.migrate!(ctx)
    assert.deepEqual(ctx.agents.get(a)!.plugins, ['core', 'memory', 'ownerprofile'])
    ctx.agents.update(a, { plugins: ['core'] })
    profilePlugin.migrate!(ctx)
    assert.deepEqual(ctx.agents.get(a)!.plugins, ['core'])
  } finally { cleanup() }
})
