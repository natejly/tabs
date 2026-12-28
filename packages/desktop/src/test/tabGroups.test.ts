import assert from 'node:assert/strict'
import { test } from 'node:test'
const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
const { bandShift, groupColumns, dropGroup, placeBeforeGroup, addToGroup, gather, groupOf, groupSlot, isBare, moveGroup, newGroup, placeInGroup, prune, runs, removeFromGroup, resetTabGroups, tabGroups, ungroup, withTab } = await import('../renderer/src/lib/tabGroups')
const { groupTabs, pinnedFirst } = await import('../renderer/src/lib/browserTabs')

test('tab groups: new group, join moves a tab between groups, leaving the last member drops the group, saved and reloaded', () => {
  resetTabGroups()
  const a = newGroup('bot', 't1'), b = newGroup('bot', 't2')
  assert.notEqual(tabGroups().find((g) => g.id === a)!.color, tabGroups().find((g) => g.id === b)!.color, 'the next colour is one not yet used')
  addToGroup(a, 't2')
  assert.deepEqual(tabGroups().map((g) => g.tabs), [['t1', 't2']], 't2 left its old group, which emptied and vanished')
  resetTabGroups(true)
  assert.equal(groupOf(tabGroups(), 't2')?.id, a, 'persisted')
  removeFromGroup('t1'); removeFromGroup('t2')
  assert.equal(tabGroups().length, 0)
  const c = newGroup('bot', 't3'); ungroup(c)
  assert.equal(tabGroups().length, 0)
})
test('tab groups: pure helpers', () => {
  const g = { id: 'g', botId: 'b', name: '', color: 'blue' as const, collapsed: false, tabs: ['b', 'c'] }
  assert.deepEqual(placeInGroup(['a', 'b', 'c', 'd', 'e'], g, 'e'), ['a', 'b', 'c', 'e', 'd'], 'a joiner sits after the last member')
  assert.deepEqual(prune([g], new Set(['c'])).map((x) => x.tabs), [['c']])
  assert.equal(prune([g], new Set()).length, 0)
  assert.deepEqual(withTab([g, { ...g, id: 'h', tabs: ['z'] }], 'h', 'b').map((x) => x.tabs), [['c'], ['z', 'b']])
})

test('tab groups: dropping on the chip joins at the start; dropping past the last tab leaves the group', () => {
  const g = { id: 'g', botId: 'b', name: '', color: 'blue' as const, collapsed: false, tabs: ['b', 'c'] }
  assert.deepEqual(placeBeforeGroup(['a', 'b', 'c', 'd'], g, 'd'), ['a', 'd', 'b', 'c'])
  assert.equal(dropGroup([g], ['a', 'b', 'c'], 'c', true), undefined, 'trailing edge of the last member')
  assert.equal(dropGroup([g], ['a', 'b', 'c'], 'c', false), g)
  assert.equal(dropGroup([g], ['a', 'b', 'c'], 'b', true), g)
})

test('tab groups: columns keep every member at least icon wide, the front one wider, and a collapsed group only the front one', () => {
  const m = (on = false, pinned = false, panes = 0) => ({ on, pinned, panes })
  assert.equal(groupColumns([m(), m(true), m(false, true)], false), 'max-content minmax(var(--g-min), var(--g-max)) minmax(var(--g-front-min), var(--g-front-max)) 64px')
  assert.equal(groupColumns([m(), m(true), m(false, true)], true), 'max-content minmax(0px, 0px) minmax(var(--g-front-min), var(--g-front-max)) minmax(0px, 0px)')
  assert.equal(groupColumns([m(false, false, 2), m()], true), 'max-content minmax(0px, 0px)', 'a resting split chip is not drawn, so it has no column')
  // a split chip shrinks down to its panes' own minimums, as a loose split does
  assert.equal(groupColumns([m(false, false, 2), m()], false), 'max-content minmax(calc(94px + 34px * 2), 400px) minmax(var(--g-min), var(--g-max))')
  assert.equal(groupColumns([m(true, false, 3)], true), 'max-content minmax(calc(94px + 34px * 3), 400px)')
})

test('tab groups: a selection of several tabs makes, joins and leaves a group in one step', () => {
  resetTabGroups()
  const a = newGroup('bot', ['t1', 't3', 't1'])
  assert.deepEqual(tabGroups().map((g) => g.tabs), [['t1', 't3']], 'every selected tab, once')
  const b = newGroup('bot', ['t3', 't4'])
  assert.deepEqual(tabGroups().map((g) => g.tabs), [['t1'], ['t3', 't4']], 't3 left its old group for the new one')
  addToGroup(a, ['t4', 't5', 't1'])
  assert.deepEqual(tabGroups().map((g) => [g.id, g.tabs]), [[a, ['t1', 't4', 't5']], [b, ['t3']]])
  removeFromGroup(['t3', 't4', 'nope'])
  assert.deepEqual(tabGroups().map((g) => g.tabs), [['t1', 't5']], 'the emptied group is gone')
  assert.deepEqual(JSON.parse(mem.get('boathouse.browser.groups')!).map((g: { tabs: string[] }) => g.tabs), [['t1', 't5']], 'saved where groups have always been saved')
  removeFromGroup(['t1', 't5'])
  assert.equal(tabGroups().length, 0)
})

test('tab groups: the strip order keeps every group one run', () => {
  const g = { id: 'g', botId: 'b', name: '', color: 'blue' as const, collapsed: false, tabs: ['b', 'd'] }
  assert.deepEqual(gather(['a', 'b', 'c', 'd', 'e'], g.tabs), ['a', 'b', 'd', 'c', 'e'], 'pulled together where the first sits')
  assert.deepEqual(gather(['a', 'b'], ['z']), ['a', 'b'], 'no member in the strip')
  assert.deepEqual(runs(['a', 'b', 'c', 'd', 'e'], [g, { ...g, id: 'h', tabs: ['a', 'c', 'e'] }]), ['a', 'c', 'e', 'b', 'd'], 'two groups whose tabs were mixed')
  assert.deepEqual(runs(['b', 'x', 'd'], [g]), ['b', 'd', 'x'], 'a tab taken out of the middle of a group comes after it')
  assert.deepEqual(placeInGroup(['a', 'b', 'd', 'c', 'e'], g, ['a', 'e']), ['b', 'd', 'a', 'e', 'c'], 'several joiners sit after the last member, in strip order')
})

test('tab groups: a dragged group lands before or after another group, never inside it', () => {
  const g = { tabs: ['b', 'c'] }, ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  assert.deepEqual(moveGroup(ids, g, 'a'), ['b', 'c', 'a', 'd', 'e', 'f', 'g'])
  assert.deepEqual(moveGroup(ids, g, 'e'), ['a', 'd', 'b', 'c', 'e', 'f', 'g'])
  assert.deepEqual(moveGroup(ids, g, null), ['a', 'd', 'e', 'f', 'g', 'b', 'c'], 'the end of the strip')
  // a [b c] d [e f] g: the second group is one unit, 300 px wide
  const unit = (first: string, left: number, right: number, pinned = false) => ({ first, left, right, pinned })
  const units = [unit('a', 0, 100), unit('b', 110, 310), unit('d', 320, 420), unit('e', 430, 730), unit('g', 740, 840)]
  const at = (x: number, own = 1) => groupSlot(units, own, x)
  assert.deepEqual(at(20), { before: 'a', line: 0 })
  assert.equal(at(80), null, 'just before itself: nothing moves')
  assert.equal(at(200), null, 'on itself')
  assert.equal(at(340), null)
  assert.deepEqual(at(400), { before: 'e', line: 425 }, 'past the middle of the tab after it')
  assert.deepEqual(at(500), { before: 'e', line: 425 }, 'over the first half of a group: before all of it')
  assert.deepEqual(at(600), { before: 'g', line: 735 }, 'over its second half: after all of it')
  assert.deepEqual(at(9000), { before: null, line: 840 }, 'the end of the strip')
  assert.deepEqual(at(150, 3), { before: 'b', line: 105 }, 'and leftwards')
  assert.equal(groupSlot([units[1]!], 0, 9000), null, 'nothing else in the strip')
  assert.equal(groupSlot(units, -1, 20), null, 'a group that is not drawn')
})

test('tab groups: pinned tabs stay first when a group is dragged', () => {
  const unit = (first: string, left: number, pinned = false) => ({ first, left, right: left + 100, pinned })
  const units = [unit('p', 0, true), unit('q', 100, true), unit('a', 200), unit('g', 300), unit('z', 400)]
  assert.deepEqual(groupSlot(units, 3, 10), { before: 'a', line: 200 }, 'a group with no pinned tab lands after them')
  assert.deepEqual(groupSlot(units, 1, 10), { before: 'p', line: 0 })
  assert.equal(groupSlot(units, 1, 480), null, 'one with a pinned tab stays among them')
  assert.deepEqual(groupSlot(units, 0, 480), { before: 'a', line: 200 })
})

test('tab groups: a dragged group takes along a split drawn in it, and leaves one drawn outside it alone', () => {
  // a b in the group, c split with a: a comes first, so the split is drawn in the group: [c a b] d e
  const g = { tabs: ['a', 'b'] }, ids = ['a', 'b', 'c', 'd', 'e'], split = ['c', 'a']
  assert.deepEqual(moveGroup(ids, g, 'e', split), ['d', 'a', 'b', 'c', 'e'], 'the outside tab goes too, and a is still first, so the split is still drawn in the group')
  assert.deepEqual(moveGroup(ids, g, null, split), ['d', 'e', 'a', 'b', 'c'])
  assert.deepEqual(moveGroup(['d', 'e', 'a', 'b', 'c'], g, 'd', split), ['a', 'b', 'c', 'd', 'e'])
  // the outside tab is a member of another group: the split stays where it is drawn, with its first tab
  assert.deepEqual(moveGroup(['n', 'a', 'c', 'z'], { tabs: ['a'] }, null, split), ['n', 'z', 'a', 'c'])
  // x comes first and is not in the group, so the split is drawn before it: [x a] [b] d
  assert.deepEqual(moveGroup(['x', 'a', 'b', 'd'], g, null, ['x', 'a']), ['x', 'd', 'a', 'b'], 'to the right: the split keeps its place')
  assert.deepEqual(moveGroup(['x', 'a', 'b', 'd'], g, 'x', ['x', 'a']), ['b', 'x', 'a', 'd'], 'in front of the split: it is not pulled in')
  assert.deepEqual(moveGroup(ids, g, 'e', ['c', 'd']), ['c', 'd', 'a', 'b', 'e'], 'a split of other tabs changes nothing')
})

test('tab groups: next to a split that joins tabs of several groups, a dragged group lands in the gap the line shows', () => {
  const grp = (id: string, tabs: string[]) => ({ id, botId: 'b', name: id, color: 'blue' as const, collapsed: false, tabs })
  // As components/BrowserStrip.tsx draws it: the split where its first tab sits, a group where its first tab is saved, even when that one is drawn in the split.
  const draw = (ids: readonly string[], gs: ReturnType<typeof grp>[], split: string[] | null) => {
    const lead = ids.find((x) => split?.includes(x)), chips = (x: string) => (split?.includes(x) ? (x === lead ? split : []) : [x])
    return [...new Set(ids.map((x) => groupOf(gs, x)?.id ?? x))].flatMap((id) => { const g = gs.find((y) => y.id === id), tabs = (g ? ids.filter((x) => g.tabs.includes(x)) : [id]).flatMap(chips); return g || tabs.length ? [{ id, tabs, first: g ? ids.find((x) => g.tabs.includes(x))! : id, split: !!lead && tabs.includes(lead), bare: !tabs.length }] : [] })
  }
  const show = (ids: readonly string[], gs: ReturnType<typeof grp>[], split: string[] | null) => draw(ids, gs, split).map((u) => (u.id === u.tabs[0] ? u.tabs.join('+') : `${u.id}[${u.tabs.join(' ')}]`)).join(' ')
  // The split a+b is loose and b is Work's first tab: in front of Work is before b, not before the first tab drawn in Work.
  const work = grp('Work', ['b', 'c']), pets = grp('Pets', ['d']), ids = ['a', 'b', 'c', 'd', 'e'], split = ['a', 'b']
  assert.equal(show(ids, [work, pets], split), 'a+b Work[c] Pets[d] e')
  assert.equal(show(moveGroup(ids, pets, 'b', split, [work, pets]), [work, pets], split), 'a+b Pets[d] Work[c] e')
  // Pets has the split with Work's b in it: Work keeps its place and its tab when Pets goes.
  assert.equal(show(moveGroup(['d', 'b', 'c', 'e'], pets, 'e', ['d', 'b'], [work, pets]), [work, pets], ['d', 'b']), 'Work[c] Pets[d b] e')
  // Work's only tab is in the split, so just its name is left. That tab cannot come first in the split, so the name never goes in front of it, and the line says so.
  const bare = [grp('Work', ['b'])], units = draw(['x', 'a', 'b', 'y'], bare, split).map((u, i) => ({ ...u, left: i * 100, right: i * 100 + 90, pinned: false }))
  assert.equal(show(['x', 'a', 'b', 'y'], bare, split), 'x a+b Work[] y')
  assert.equal(groupSlot(units, 2, 10), null)
  assert.deepEqual(groupSlot(units, 2, 390), { before: null, line: 390 })

  // Every strip of five tabs in up to two groups, with every split of two or none, every group dropped on every gap.
  const all = ['a', 'b', 'c', 'd', 'e'], splits = [null, ...all.flatMap((x) => all.filter((y) => y !== x).map((y) => [x, y]))], wrong: string[] = []
  let moves = 0
  for (let n = 0; n < 3 ** all.length; n++) {
    const into = (k: number) => all.filter((_, i) => Math.floor(n / 3 ** i) % 3 === k), gs = [grp('G', into(1)), grp('H', into(2))].filter((g) => g.tabs.length), order = runs(all, gs)
    for (const pair of splits) {
      const us = draw(order, gs, pair).map((u, i) => ({ ...u, left: i * 100, right: i * 100 + 90, pinned: false }))
      for (const [own, u] of us.entries()) for (let gap = 0; gap <= us.length && gs.some((g) => g.id === u.id); gap++) {
        const to = groupSlot(us, own, gap * 100 - 5), rest = us.filter((x) => x !== u), at = !to?.before ? rest.length : rest.findIndex((x) => x.first === to.before)
        if (!to) { if (gap !== own && gap !== own + 1 && !us.some((x) => x.bare)) wrong.push(`${show(order, gs, pair)}: ${u.id} to ${gap} shows no line`); continue }
        moves++
        const want = [...rest.slice(0, at), u, ...rest.slice(at)].map((x) => x.id).join(' '), next = moveGroup(order, gs.find((g) => g.id === u.id)!, to.before, pair, gs)
        if (draw(next, gs, pair).map((x) => x.id).join(' ') !== want) wrong.push(`${show(order, gs, pair)}: ${u.id} to ${gap} gives ${show(next, gs, pair)}`)
      }
    }
  }
  assert.ok(moves > 10_000)
  assert.deepEqual(wrong.slice(0, 5), [])
})

test('tab groups: the same with pinned tabs and tabs a Bot is driving: the group lands in the gap the line shows, and the Bot\'s tabs stay as they are', () => {
  type G = { id: string; botId: string; name: string; color: 'blue'; collapsed: boolean; tabs: string[] }
  const grp = (id: string, tabs: string[]): G => ({ id, botId: 'b', name: id, color: 'blue', collapsed: false, tabs })
  // As components/BrowserStrip.tsx draws your side: the split where its first tab sits, a group where its first tab is saved.
  const draw = (ids: readonly string[], gs: G[], split: string[] | null, pins: ReadonlySet<string>, bots: ReadonlySet<string>) => {
    const lead = ids.find((x) => split?.includes(x)), chips = (x: string) => (split?.includes(x) ? (x === lead ? split : []) : [x]), mine = ids.filter((x) => !bots.has(x))
    return [...new Set(mine.map((x) => groupOf(gs, x)?.id ?? x))].flatMap((id, i) => {
      const g = gs.find((y) => y.id === id), tabs = (g ? mine.filter((x) => g.tabs.includes(x)) : [id]).flatMap(chips), first = g ? mine.find((x) => g.tabs.includes(x))! : id
      return g || tabs.length ? [{ id, tabs, first, left: i * 100, right: i * 100 + 90, pinned: pins.has(first), split: !!lead && tabs.includes(lead), bare: isBare(first, tabs, (x) => pins.has(x)) }] : []
    })
  }
  // Work's first tab b is drawn in a split with a: with b loose it may still go in front of that split, with b pinned and only loose tabs left it may not.
  assert.equal(isBare('b', ['c'], () => false), false)
  assert.equal(isBare('b', ['c'], (x) => x === 'b'), true)
  assert.equal(isBare('b', ['c'], () => true), false)
  assert.equal(isBare('b', [], () => false), true)
  // Two of a Bot's tabs, one of them still in a group that is dragged past the other: they keep their order.
  assert.deepEqual(moveGroup(['a', 'c', 'b', 'd'], { tabs: ['a', 'd'] }, null, null, [grp('G', ['a', 'd'])], new Set(['b', 'd'])), ['c', 'a', 'b', 'd'])
  assert.deepEqual(moveGroup(['c', 'a', 'd', 'b'], { tabs: ['a', 'b'] }, 'c', null, [grp('G', ['a', 'b'])], new Set(['b', 'd'])), ['a', 'c', 'd', 'b'])
  const all = ['a', 'b', 'c', 'd'], splits = [null, ...all.flatMap((x) => all.filter((y) => y !== x).map((y) => [x, y]))], wrong: string[] = []
  let moves = 0
  for (let n = 0; n < 3 ** all.length; n++) {
    const into = (k: number) => all.filter((_, i) => Math.floor(n / 3 ** i) % 3 === k), gs = [grp('G', into(1)), grp('H', into(2))].filter((g) => g.tabs.length)
    for (const pair of splits) for (let p = 0; p <= all.length; p++) for (const bot of [undefined, ...all]) {
      const pins = new Set(all.slice(0, p)), bots = new Set(bot ? [bot] : []), strip = (o: readonly string[]) => pinnedFirst(groupTabs(o.map((id) => ({ id, kind: 'web' as const })), (t) => bots.has(t.id)), pins).map((t) => t.id)
      const ids = strip(all), us = draw(ids, gs, pair, pins, bots), as = (o: readonly string[]) => draw(o, gs, pair, pins, bots).map((x) => `${x.id}[${x.tabs.join(' ')}]`).join(' ')
      for (const [own, u] of us.entries()) for (let gap = 0; gap <= us.length && gs.some((g) => g.id === u.id); gap++) {
        const to = groupSlot(us, own, gap * 100 - 5), rest = us.filter((x) => x !== u), at = !to?.before ? rest.length : rest.findIndex((x) => x.first === to.before)
        if (!to) continue
        moves++
        const next = moveGroup(ids, gs.find((g) => g.id === u.id)!, to.before, pair, gs, bots), after = strip(next)
        const want = [...rest.slice(0, at), u, ...rest.slice(at)].map((x) => `${x.id}[${x.tabs.join(' ')}]`).join(' '), names = `pinned ${[...pins].join('')}, Bot ${bot ?? '-'}, split ${pair?.join('+') ?? '-'}`
        if (as(after) !== want) wrong.push(`${as(ids)} (${names}): ${u.id} to ${gap} gives ${as(after)}`)
        if ([...next].sort().join('') !== 'abcd' || (bot && next.at(-1) !== bot)) wrong.push(`${as(ids)} (${names}): ${u.id} to ${gap} saves ${next.join(' ')}`)
      }
    }
  }
  assert.ok(moves > 10_000)
  assert.deepEqual(wrong.slice(0, 5), [])
})

test('tab groups: while a tab is dragged, a group\'s name and band make room so the slot opens inside the band only for a tab that joins', () => {
  // a [b c] d
  const g = { tabs: ['b', 'c'] }, ids = ['a', 'b', 'c', 'd'], at = (from: string, slot: number, joins: boolean) => { const s = bandShift(ids, g, from, slot, joins); return [s.left, s.right] }
  assert.deepEqual(at('d', 1, true), [0, 1], 'd before b, in: the band grows over the slot, the name stays in front')
  assert.deepEqual(at('d', 1, false), [1, 1], 'd after a, out: the same place in the order, and the whole group moves over')
  assert.deepEqual(at('d', 3, false), [0, 0], 'on its own place')
  assert.deepEqual(at('a', 0, true), [-1, 0], 'a before b, in: the name moves in front of the slot')
  assert.deepEqual(at('a', 2, false), [-1, -1], 'a past c, out: the whole group moves over')
  assert.deepEqual(at('c', 2, true), [0, 0], 'a member on its own place')
  assert.deepEqual(at('b', 1, false), [1, 0], 'the first member, out to the left')
  assert.deepEqual(at('c', 2, false), [0, -1], 'the last member, out to the right')
  assert.deepEqual(bandShift(ids, { tabs: ['b'] }, 'b', 0, false), { left: 1, right: 0 }, 'an only member, out to the left')
  assert.deepEqual(bandShift(ids, { tabs: ['b'] }, 'b', 3, false), { left: 0, right: -1 }, 'and to the right')
})
