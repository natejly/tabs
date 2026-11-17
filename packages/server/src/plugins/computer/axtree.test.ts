import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flatten, forget, ingest, lookup, seedWith } from './axtree.js'

seedWith(() => 0) // refs count from e1 so expectations stay readable

type T = { role: string; name?: string; value?: string; ref_id?: string; states?: string[]; available_actions?: string[]; native_id?: { kind: string; value: string }; children?: T[] }
let snap = 0
// Fresh ref_ids on every snapshot, like the real CLI: only the structure is the same.
const stamp = (t: T, id: number): T => ({ ...t, ...(t.ref_id ? { ref_id: `@s${id}:${t.ref_id}` } : {}), ...(t.children ? { children: t.children.map((c) => stamp(c, id)) } : {}) })
const data = (tree: T, complete = true) => ({ app: 'Finder', complete, tree: stamp(tree, ++snap) })
const row = (name: string, n: number, extra: Partial<T> = {}): T => ({ role: 'row', name, ref_id: `e${n}`, available_actions: ['Click'], ...extra })
const win = (title: string, kids: T[]): T => ({ role: 'window', name: title, children: [{ role: 'list', name: 'Files', ref_id: 'e1', children: kids }] })
const pad = Array.from({ length: 12 }, (_, i) => row(`Pad ${i}`, 50 + i)) // keeps a small diff well under the 70% fallback
const bot = () => `b${Math.random()}`
const refOf = (text: string, name: string) => new RegExp(`(e\\d+) \\w+ "${name}"`).exec(text)?.[1]

test('first snapshot: full tree text with one-space indent, value, states and actions rendered tersely', () => {
  const b = bot()
  const out = ingest(b, 'Finder', data(win('Applications', [
    row('Desktop', 2, { role: 'treeitem', value: 'Desktop', states: ['focused', 'expanded'], available_actions: ['Click', 'RightClick'] }),
    row('Notes', 3, { value: '3 items' }),
    { role: 'image', name: 'icon' },
  ])))
  assert.equal(out, [
    'Finder: full tree, 5 elements. Refs (eN) stay the same across snapshots while the element exists.',
    'window "Applications"',
    ' e1 list "Files"',
    '  e2 treeitem "Desktop" [focused,expanded] {Click,RightClick}', // value equal to name is dropped
    '  e3 row "Notes" = "3 items"',
    '  image "icon"', // no ref, no actions
  ].join('\n'))
  forget(b)
})

test('long names and values are capped at 200 characters; the table keeps the full name', () => {
  const b = bot()
  const name = `${'x'.repeat(300)} Send`
  const out = ingest(b, 'A', data(win('w', [row(name, 2)])))
  assert.ok(out.includes(`"${'x'.repeat(200)}…"`))
  assert.ok(!out.includes('Send"'))
  assert.equal(lookup(b, 'e2')?.name, name) // classification must still see the keyword
})

test('stable refs: an unchanged element keeps its ref while the agent-desktop ref changes underneath', () => {
  const b = bot()
  ingest(b, 'Finder', data(win('A', [row('One', 2), row('Two', 3)])))
  const ad1 = lookup(b, 'e3')!.ad
  const out = ingest(b, 'Finder', data(win('A', [row('One', 2), row('Two', 3)])))
  assert.match(out, /no changes since your last snapshot/)
  assert.notEqual(lookup(b, 'e3')!.ad, ad1)
  assert.match(lookup(b, 'e3')!.ad, /^@s\d+:e3$/)
  assert.equal(lookup(b, 'e3')!.name, 'Two')
})

test('inserting into a list keeps the other refs and shows one added subtree under its anchor', () => {
  const b = bot()
  ingest(b, 'Finder', data(win('A', [row('One', 2), row('Two', 3)])))
  const out = ingest(b, 'Finder', data(win('A', [row('One', 2), row('New', 3, { children: [{ role: 'statictext', name: 'inner', value: 'hi' }] }), row('Two', 4)])))
  assert.equal(lookup(b, 'e2')!.name, 'One')
  assert.equal(lookup(b, 'e3')!.name, 'Two')
  assert.equal(refOf(out, 'New'), 'e4') // a new ref, past every earlier one
  assert.equal(out, [
    'Finder: changes since your last snapshot: 2 added, 0 removed, 0 changed, 4 unchanged. Pass full: true for the whole tree.',
    '+ under e1',
    '+ e4 row "New"',
    '+  statictext "inner" = "hi"',
  ].join('\n'))
})

test('a removed element is unknown afterwards and its ref is never given to another element', () => {
  const b = bot()
  const first = ingest(b, 'Finder', data(win('A', [row('One', 2), row('Two', 3), ...pad])))
  const two = refOf(first, 'Two')!
  const out = ingest(b, 'Finder', data(win('A', [row('One', 2), row('Three', 4), ...pad])))
  assert.match(out, new RegExp(`^- ${two} row "Two"$`, 'm'))
  assert.equal(lookup(b, two), undefined)
  const three = refOf(out, 'Three')!
  assert.notEqual(three, two)
  // it comes back: a new ref, neither its old one nor Three's
  const back = ingest(b, 'Finder', data(win('A', [row('One', 2), row('Two', 3), row('Three', 4), ...pad])))
  const again = refOf(back, 'Two')!
  assert.ok(![two, three].includes(again))
  assert.equal(lookup(b, two), undefined)
  assert.equal(Number(again.slice(1)) > Number(three.slice(1)), true)
})

test('only the topmost removed node of a removed subtree is listed', () => {
  const b = bot()
  const kids = [row('Keep', 2), row('Folder', 3, { children: [row('a', 4), row('b', 5)] })]
  ingest(b, 'Finder', data(win('A', kids)))
  const out = ingest(b, 'Finder', data(win('A', [kids[0]!])))
  assert.match(out, /3 removed|^- /m)
  assert.equal(out.split('\n').filter((l) => l.startsWith('- ')).length, 1)
  assert.match(out, /^- e3 row "Folder"$/m)
  assert.match(out, /3 removed, 0 changed/)
})

test('changed value, states and actions are reported as ~ lines', () => {
  const b = bot()
  const fields = (n: number, extra: Partial<T>) => ({ role: 'textfield', name: 'Search', ref_id: `e${n}`, ...extra })
  ingest(b, 'Finder', data(win('A', [fields(2, { value: 'a' }), row('Pad1', 3), row('Pad2', 4), row('Pad3', 5), row('Pad4', 6)])))
  const out = ingest(b, 'Finder', data(win('A', [fields(2, { value: 'b', states: ['focused'], available_actions: ['Click', 'SetValue'] }), row('Pad1', 3), row('Pad2', 4), row('Pad3', 5), row('Pad4', 6)])))
  assert.match(out, /1 changed, \d+ unchanged/)
  assert.match(out, /^~ e2 textfield "Search": value "a" -> "b"; states \[\] -> \[focused\]; actions \[\] -> \[Click,SetValue\]$/m)
})

test('window title changes keep every ref (the title is not part of identity)', () => {
  const b = bot()
  ingest(b, 'Finder', data(win('Applications', [row('One', 2), row('Two', 3), ...pad])))
  const out = ingest(b, 'Finder', data(win('Utilities', [row('One', 2), row('Two', 3), ...pad])))
  assert.equal(lookup(b, 'e2')!.name, 'One')
  assert.equal(lookup(b, 'e3')!.name, 'Two')
  assert.match(out, /0 added, 0 removed, 1 changed/) // only the title itself, as a name change on the window
  assert.match(out, /~ window "Utilities": name "Applications" -> "Utilities"/)
})

test('identity: native id beats the name; twins get occurrence indexes', () => {
  const [a, b2] = [flatten({ role: 'window', children: [{ role: 'button', name: 'Old', native_id: { kind: 'x', value: 'id1' } }, { role: 'button', name: 'Dup' }, { role: 'button', name: 'Dup' }] }), flatten({ role: 'window', children: [{ role: 'button', name: 'New', native_id: { kind: 'x', value: 'id1' } }] })]
  assert.equal(a[1]!.key, b2[1]!.key)
  assert.notEqual(a[2]!.key, a[3]!.key)
  assert.match(a[3]!.key, /\|Dup#1$/)
})

test('headers: full, diff, no change; the ratio fallback returns the full tree', () => {
  const b = bot()
  const many = Array.from({ length: 30 }, (_, i) => row(`Item ${i}`, i + 2))
  const first = ingest(b, 'Finder', data(win('A', many)))
  assert.match(first, /^Finder: full tree, 32 elements\. Refs \(eN\) stay the same across snapshots while the element exists\.\n/)
  assert.equal(ingest(b, 'Finder', data(win('A', many))), 'Finder: no changes since your last snapshot.')
  const small = ingest(b, 'Finder', data(win('A', [...many.slice(0, 29), row('Changed', 31)])))
  assert.match(small, /^Finder: changes since your last snapshot: 1 added, 1 removed, 0 changed, 31 unchanged\. Pass full: true for the whole tree\.\n/)
  // everything replaced: the diff is as long as the tree, so the Bot gets the tree
  const swapped = ingest(b, 'Finder', data(win('A', many.map((r, i) => ({ ...r, name: `Other ${i}` })))))
  assert.match(swapped, /^Finder: full tree, 32 elements/)
  // full: true asks for it explicitly, with refs unchanged
  const again = ingest(b, 'Finder', data(win('A', many.map((r, i) => ({ ...r, name: `Other ${i}` })))), { full: true })
  assert.match(again, /^Finder: full tree, 32 elements/)
  assert.equal(refOf(again, 'Other 3'), refOf(swapped, 'Other 3'))
})

test('complete: false adds a truncation note to full, diff and no-change output', () => {
  const b = bot()
  const note = /\(complete: false\)/
  assert.match(ingest(b, 'Finder', data(win('A', [row('One', 2), row('Two', 3), row('Three', 4)]), false)), note)
  assert.match(ingest(b, 'Finder', data(win('A', [row('One', 2), row('Two', 3), row('Three', 4)]), false)), /no changes[^\n]*\nNote: .*\(complete: false\)/)
  assert.ok(!note.test(ingest(b, 'Finder', data(win('A', [row('One', 2), row('Two', 3), row('Three', 4)])))))
})

test('diff bases are per app; the ref table is only the newest snapshot, of any app', () => {
  const b = bot()
  ingest(b, 'Finder', { ...data(win('A', [row('One', 2)])) })
  const mail = ingest(b, 'Mail', { ...data(win('Inbox', [row('Msg', 2)])) })
  assert.match(mail, /^Mail: full tree/) // Mail had no base of its own
  assert.equal(lookup(b, 'e2'), undefined) // Finder's refs retired by the newer Mail snapshot
  assert.equal(lookup(b, 'e4')?.name, 'Msg')
  const finder = ingest(b, 'Finder', data(win('A', [row('One', 2)])))
  assert.match(finder, /^Finder: no changes/) // Finder's own base survived Mail
  assert.equal(lookup(b, 'e2')?.name, 'One') // and its refs are valid again
  assert.equal(lookup(b, 'e4'), undefined)
})

test('Bots are independent: counters, bases and tables', () => {
  const [x, y] = [bot(), bot()]
  ingest(x, 'Finder', data(win('A', [row('One', 2)])))
  ingest(x, 'Finder', data(win('A', [row('One', 2), row('Two', 3)])))
  assert.match(ingest(y, 'Finder', data(win('A', [row('One', 2)]))), /full tree/)
  assert.equal(lookup(y, 'e2')?.name, 'One')
  assert.equal(lookup(y, 'e3'), undefined)
  forget(x)
  assert.equal(lookup(x, 'e2'), undefined)
  assert.equal(lookup(y, 'e2')?.name, 'One')
})

test('at most 8 apps are remembered per Bot: the oldest loses its diff base', () => {
  const b = bot()
  for (let i = 0; i < 9; i++) ingest(b, `App${i}`, data(win('w', [row('x', 2)])))
  assert.match(ingest(b, 'App0', data(win('w', [row('x', 2)]))), /full tree/)
  assert.match(ingest(b, 'App8', data(win('w', [row('x', 2)]))), /no changes/)
})

test('the ref counter starts at a random base, so refs from before a restart are not another element now', () => {
  seedWith()
  try {
    const [x, y] = [bot(), bot()]
    const first = (b: string) => Number(refOf(ingest(b, 'Finder', data(win('A', [row('One', 2)]))), 'One')!.slice(1))
    const [a, b] = [first(x), first(y)]
    assert.ok(a >= 100_001 && a <= 1_000_001 && b >= 100_001)
    assert.ok(a < 1_000_000 + 3)
  } finally { seedWith(() => 0) }
})
