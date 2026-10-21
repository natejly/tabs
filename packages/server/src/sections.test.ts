import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile, Section, SectionsState } from '@grokbot/protocol'
import type { Ctx } from './ctx.js'
import { createApp } from './http.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
function withCtx(fn: (x: { ctx: Ctx; main: string; app: ReturnType<typeof createApp>; api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(path, { method, headers: H, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  return fn({ ctx, main: ctx.agents.ensureMain().id, app, api }).finally(() => (ctx.scheduler.stop(), cleanup()))
}
const sys = (ctx: Ctx, id: string, chat?: string) => {
  const a = ctx.agents.get(id)!
  return buildSystem(ctx, a, buildSnapshot(ctx, a), chat ? ctx.agents.get(chat) : undefined).map((b) => b.text)
}
const call = (ctx: Ctx, agentId: string, name: string, input: Record<string, unknown>, chatId = agentId) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(agentId)!, tAgentId: chatId, tSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' } } as never) as Promise<string>

test('create, rename, layout, membership; unknown ids and double homes are rejected', () => withCtx(async ({ ctx, api }) => {
  const a = ctx.agents.create({ name: 'A' }).id, b = ctx.agents.create({ name: 'B' }).id, c = ctx.agents.create({ name: 'C' }).id
  const made = await api('POST', '/api/sections', { memberIds: [a, b] })
  assert.equal(made.status, 201)
  const sid = (made.json as Section).id
  assert.equal(ctx.agents.get(a)!.sectionId, sid)
  let st = (await api('GET', '/api/sections')).json as SectionsState
  assert.deepEqual(st.layout.order, [sid, c]) // the section took the first member's place
  assert.deepEqual(st.layout.members[sid], [a, b])
  assert.equal((await api('PATCH', `/api/sections/${sid}`, { name: 'Trip', color: 'green' })).json.name, 'Trip')
  assert.equal((await api('PATCH', `/api/sections/${sid}`, { instructions: 'x'.repeat(8001) })).status, 400)
  assert.equal((await api('PATCH', '/api/sections/nope', { name: 'q' })).status, 404)

  assert.equal((await api('PUT', '/api/sections/layout', { order: [sid, c], pins: ['ghost'], members: { [sid]: [a, b] } })).status, 400)
  assert.equal((await api('PUT', '/api/sections/layout', { order: [sid, c, a], pins: [], members: { [sid]: [a, b] } })).status, 400)
  assert.equal((await api('PUT', '/api/sections/layout', { order: [sid, c], pins: [], members: { [sid]: [a, b, b] } })).status, 400)
  const ok = await api('PUT', '/api/sections/layout', { order: [c, sid], pins: [b], members: { [sid]: [b, a] } })
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.json.layout, { order: [c, sid], pins: [b], members: { [sid]: [b, a] } })
  // moving c in and a out through layout changes membership
  await api('PUT', '/api/sections/layout', { order: [a, sid], pins: [], members: { [sid]: [c, b] } })
  assert.equal(ctx.agents.get(a)!.sectionId, undefined)
  assert.equal(ctx.agents.get(c)!.sectionId, sid)
  // the main Bot is the rail mark, never in the layout
  assert.equal((await api('PUT', '/api/sections/layout', { order: [ctx.agents.ensureMain().id, sid], pins: [], members: { [sid]: [c, b] } })).status, 400)
  // a plain agent patch is reflected in the derived layout
  await api('PATCH', `/api/agents/${c}`, { sectionId: null, hidden: true, markedUnread: true })
  st = (await api('GET', '/api/sections')).json
  assert.deepEqual(st.layout.members[sid], [b])
  assert.ok(st.layout.order.includes(c))
  assert.deepEqual([ctx.agents.get(c)!.hidden, ctx.agents.get(c)!.markedUnread], [true, true])
  await api('PATCH', `/api/agents/${c}`, { hidden: false, markedUnread: false })
  assert.deepEqual([ctx.agents.get(c)!.hidden, ctx.agents.get(c)!.markedUnread], [undefined, undefined])
}))

test('a "sections" SSE event follows every change', () => withCtx(async ({ ctx, api }) => {
  const seen: SectionsState[] = []
  ctx.hub.subscribe((ch, p) => { if (ch === 'sections') seen.push(p as SectionsState) })
  const s = (await api('POST', '/api/sections', {})).json as Section
  await api('PATCH', `/api/sections/${s.id}`, { collapsed: true })
  assert.equal(seen.length, 2)
  assert.equal(seen[1]!.sections[0]!.collapsed, true)
}))

test('context: instructions are their own block, only for members; a group chat brings its own section', () => withCtx(async ({ ctx, api }) => {
  const a = ctx.agents.create({ name: 'A' }).id, b = ctx.agents.create({ name: 'B' }).id
  const s1 = (await api('POST', '/api/sections', { name: 'Trip', instructions: 'Going to Lisbon in May.', memberIds: [a] })).json as Section
  const s2 = (await api('POST', '/api/sections', { name: 'Work', instructions: 'Quarterly plan.' })).json as Section
  const before = sys(ctx, a)
  assert.equal(before.at(-1), 'Section "Trip":\nGoing to Lisbon in May.')
  assert.ok(!sys(ctx, b).join('\n').includes('Lisbon'))
  const persona = before[1]
  await api('PATCH', `/api/sections/${s2.id}`, { instructions: 'changed' }) // another section: this Bot's blocks are byte-identical
  assert.deepEqual(sys(ctx, a), before)
  await api('PATCH', `/api/sections/${s1.id}`, { instructions: 'Lisbon, June.' })
  const after = sys(ctx, a)
  assert.equal(after[1], persona) // the cached persona block is untouched
  assert.equal(after.at(-1), 'Section "Trip":\nLisbon, June.')
  await api('PATCH', `/api/sections/${s1.id}`, { instructions: '  ' })
  assert.ok(!sys(ctx, a).join('\n').includes('Section "'))
  // group chat in Work: member A (in Trip) sees only the chat's section; B (none) sees it too
  const room = ctx.agents.create({ name: 'Room', kind: 'room', memberAgentIds: [a, b], sectionId: s2.id }).id
  await api('PATCH', `/api/sections/${s1.id}`, { instructions: 'Lisbon, June.' })
  const inRoom = sys(ctx, a, room).join('\n')
  assert.match(inRoom, /Section "Work":\nchanged/)
  assert.doesNotMatch(inRoom, /Lisbon/)
  assert.match(sys(ctx, b, room).join('\n'), /Section "Work"/)
}))

test('section files: shared by members, tools work on both kinds, budget is shared, delete removes them', () => withCtx(async ({ ctx, api }) => {
  const a = ctx.agents.create({ name: 'A' }).id, b = ctx.agents.create({ name: 'B' }).id, out = ctx.agents.create({ name: 'Out' }).id
  const s = (await api('POST', '/api/sections', { memberIds: [a, b] })).json as Section
  const made = await call(ctx, a, 'file_create', { name: 'brief.md', text: 'SHARED-BRIEF', scope: 'section' })
  const id = /file (\S+) /.exec(made)![1]!
  const f = ctx.store<BotFile>('files').get(id)!
  assert.deepEqual([f.agentId, f.ownerKind], [s.id, 'section'])
  await call(ctx, a, 'file_create', { name: 'mine.md', text: 'MINE' })
  assert.equal((await call(ctx, b, 'file_read', { id })).split('\n')[1], 'SHARED-BRIEF')
  await call(ctx, b, 'file_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'BRIEF', new: 'PLAN' }] })
  assert.equal(ctx.store<BotFile>('files').get(id)!.text, 'SHARED-PLAN')
  assert.match(await call(ctx, a, 'file_list', {}), /brief\.md .*\(section\)/)
  const txt = sys(ctx, a).join('\n')
  assert.match(txt, new RegExp(`- ${id} · brief\\.md · \\d+ B · v2 \\(section\\)`))
  assert.match(txt, /=== brief\.md \(.+, v2, section\) ===\nSHARED-PLAN/)
  assert.ok(txt.indexOf('mine.md') < txt.indexOf('brief.md')) // Bot files first
  // outside the section: not listed, not readable
  assert.ok(!sys(ctx, out).join('\n').includes('SHARED-PLAN'))
  await assert.rejects(call(ctx, out, 'file_read', { id }), /No such file/)
  await assert.rejects(call(ctx, out, 'file_create', { name: 'x.md', text: 'x', scope: 'section' }), /not in a section/)
  // a group chat in the section shares it with a member from elsewhere
  const room = ctx.agents.create({ name: 'R', kind: 'room', memberAgentIds: [out, a], sectionId: s.id }).id
  assert.equal((await call(ctx, out, 'file_read', { id }, room)).split('\n')[1], 'SHARED-PLAN')
  assert.match(sys(ctx, out, room).join('\n'), /SHARED-PLAN/)
  // owner upload through the route
  assert.equal((await api('POST', '/api/files', { agentId: s.id, ownerKind: 'section', name: 'up.md', text: 'u' })).status, 200)
  assert.equal((await api('POST', '/api/files', { agentId: 'nope', ownerKind: 'section', name: 'up.md', text: 'u' })).status, 404)
  // moving a Bot out removes the section files from its context and copies nothing
  await api('PATCH', `/api/agents/${b}`, { sectionId: null })
  assert.ok(!sys(ctx, b).join('\n').includes('SHARED-PLAN'))
  assert.equal(ctx.store<BotFile>('files').list(b).length, 0)
  // delete: members return in place, files go with it
  const del = await api('DELETE', `/api/sections/${s.id}`)
  assert.deepEqual([del.status, del.json.deletedFiles], [200, 2])
  assert.equal(ctx.store<BotFile>('files').get(id), undefined)
  assert.equal(ctx.store<BotFile>('files').list(a).length, 1)
  const st = (await api('GET', '/api/sections')).json as SectionsState
  assert.deepEqual(st.sections, [])
  assert.ok(st.layout.order.includes(a) && st.layout.order.includes(room) === true)
}))
