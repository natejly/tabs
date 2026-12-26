import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import { buildPresentation, fallbackPresentation, humanizeKey, lookupTimeout, presentationText, sanitizePresentation, sanitizeText, TAINT_WARNING } from './present.js'
import type { ToolDef } from './tools/types.js'

const agent = {} as Agent
const def = (present?: ToolDef['present']): ToolDef => ({ name: 't', description: '', properties: {}, required: [], summary: () => 'Do the thing', run: async () => '', present })
const o = { agent, tainted: false, outbound: false }

test('humanizeKey', () => {
  assert.equal(humanizeKey('eventId'), 'Event')
  assert.equal(humanizeKey('messageIds'), 'Messages')
  assert.equal(humanizeKey('send_to'), 'Send to')
  assert.equal(humanizeKey('user_id'), 'User')
  assert.equal(humanizeKey('valid'), 'Valid')
})

test('fallback: booleans, arrays, long strings, nested, null, secrets', () => {
  const p = fallbackPresentation('x', { ok: true, off: false, ids: ['a', 'b'], long: 'z'.repeat(500), nest: { a: 1, b: 2 }, gone: null, apiKey: 'sk-123', password: 'hunter2' }, 'Title')
  const f = Object.fromEntries(p.fields!.map((x) => [x.label, x.value]))
  assert.equal(f.Ok, 'Yes')
  assert.equal(f.Off, 'No')
  assert.equal(f.Ids, '2 items')
  assert.equal(f.Long.length, 200)
  assert.ok(f.Long.endsWith('…'))
  assert.equal(f.Nest, '2 fields')
  assert.equal('Gone' in f, false)
  assert.equal(f['Api key'], '(hidden)')
  assert.ok(!JSON.stringify(p).includes('sk-123') && !JSON.stringify(p).includes('hunter2'))
  assert.deepEqual(p.items!.map((i) => i.primary), ['a', 'b'])
  assert.equal(p.title, 'Title')
})

test('sanitize: control and bidi chars, newlines, cap, literal html', () => {
  assert.equal(sanitizeText('a\nb‮C​d\u0007e', 50), 'a bCd e')
  assert.equal(sanitizeText('a\nb', 50, true), 'a\nb')
  assert.equal(sanitizeText('<b>**hi**</b>', 50), '<b>**hi**</b>')
  assert.equal(sanitizeText('abcdef', 4), 'abc…')
})

test('sanitizePresentation: caps and href filter', () => {
  const p = sanitizePresentation({
    title: 't',
    items: Array.from({ length: 30 }, (_, i) => ({ icon: 'mail', primary: `m${i}`, href: i === 0 ? 'javascript:alert(1)' : i === 1 ? 'https://x.dev/a' : undefined })),
    fields: Array.from({ length: 20 }, (_, i) => ({ label: `l${i}`, value: 'v' })),
  })
  assert.equal(p.items!.length, 20)
  assert.equal(p.fields!.length, 12)
  assert.equal(p.items![0].href, undefined)
  assert.equal(p.items![1].href, 'https://x.dev/a')
})

test('buildPresentation: plugin result, throw, timeout, taint warning', async () => {
  const ok = await buildPresentation({} as never, def(async () => ({ title: 'Send mail', items: [{ icon: 'mail', primary: 'Hi\nthere' }], warning: 'Big' })), {}, { ...o, outbound: true })
  assert.equal(ok.items![0].primary, 'Hi there')
  assert.equal(ok.warning, 'Big')
  const t = await buildPresentation({} as never, def(async () => ({ title: 'x', warning: 'Big' })), {}, { ...o, outbound: true, tainted: true })
  assert.equal(t.warning, `Big ${TAINT_WARNING}`)
  const tn = await buildPresentation({} as never, def(), { a: 1 }, { ...o, outbound: true, tainted: true })
  assert.equal(tn.warning, TAINT_WARNING)
  assert.equal((await buildPresentation({} as never, def(async () => ({ title: 'x', warning: 'W' })), {}, { ...o, tainted: true })).warning, 'W') // not outbound
  const bad = await buildPresentation({} as never, def(async () => { throw new Error('nope') }), { eventId: 'e1' }, o)
  assert.equal(bad.title, 'Do the thing?')
  assert.equal(bad.fields![0].label, 'Event')
  assert.ok(bad.summary)
  const slow = await buildPresentation({} as never, def(() => new Promise(() => {})), { q: 1 }, { ...o, timeoutMs: 20 })
  assert.ok(slow.summary && slow.fields)
})

test('lookupTimeout', async () => {
  assert.equal(await lookupTimeout(Promise.resolve(1), 50), 1)
  await assert.rejects(lookupTimeout(new Promise(() => {}), 10))
})

test('presentationText', () => {
  const s = presentationText({ title: 'T', summary: 'S', items: [{ icon: 'mail', primary: 'P', secondary: 'Q', meta: 'M' }, { icon: 'file', primary: 'Only' }], fields: [{ label: 'To', value: 'a@b' }], warning: 'W' })
  assert.equal(s, 'T\nS\n- P — Q · M\n- Only\nTo: a@b\nWarning: W')
})

test('sanitizePresentation: Change field keeps newlines', () => {
  const p = sanitizePresentation({ title: 't', fields: [{ label: 'Change', value: '- a\n+ b' }] })
  assert.equal(p.fields![0].value, '- a\n+ b')
})

test('Content and other field values keep line breaks; only the cap differs by label', () => {
  const fb = fallbackPresentation('box_write_file', { content: 'Day 1\nDay 2', instructions: 'a\nb', title: 'x\ny' })
  assert.deepEqual(fb.fields!.map((f) => f.value), ['Day 1\nDay 2', 'a\nb', 'x\ny'])
  const long = 'line\n'.repeat(500)
  const p = sanitizePresentation({ title: 't', fields: [{ label: 'Content', value: long }, { label: 'Instructions', value: long }] })
  assert.equal(p.fields![0].value.length, 2000)
  assert.equal(p.fields![1].value.length, 200)
  assert.ok(p.fields![1].value.includes('\n'))
  assert.match(p.warning!, /Showing first 2000 of 2500/)
  assert.equal(sanitizePresentation({ title: 'a\nb', summary: 's\nt', fields: [] }).title, 'a b')
})

test('an edit reads as a diff, and a long old side does not push the new one off the card', () => {
  for (const input of [{ path: 'a.ts', old: 'x = 1\ny = 2', new: 'x = 3' }, { file_path: 'a.ts', old_string: 'x = 1\ny = 2', new_string: 'x = 3' }]) {
    const p = sanitizePresentation(fallbackPresentation('box_edit_file', input))
    assert.equal(p.fields?.find((f) => f.label === 'Change')?.value, '- x = 1\n- y = 2\n+ x = 3')
    assert.ok(!p.fields?.some((f) => /^(Old|New)/.test(f.label)))
    assert.equal(p.warning, undefined)
  }
  const long = sanitizePresentation(fallbackPresentation('box_edit_file', { path: 'a', old: 'o'.repeat(5000), new: 'the replacement' }))
  assert.match(long.fields!.find((f) => f.label === 'Change')!.value, /more characters\)\n\+ the replacement$/)
  assert.match(long.warning!, /too long to show whole/)
})
