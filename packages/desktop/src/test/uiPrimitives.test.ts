// Unit tests for the shared primitives (renderer/src/ui). No DOM library is installed, so: pure logic (focus, typeahead, placement) runs directly,
// ARIA/markup runs through react-dom/server, and everything that needs a live document (focus trap, inert, Escape layering, tooltip timing) is in e2e/pr/feat-ui-primitives.spec.ts.
// Cases marked "Astryx" are adapted from Astryx tests (MIT, Meta Platforms, Inc., commit 484f7afb): utils/typeaheadMatch.test.ts, hooks/useListFocus.test.tsx, SegmentedControl.test.tsx.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup as html } from 'react-dom/server'
import { findItemIndex, rovingTarget, tabTarget } from '../renderer/src/ui/focus'
import { computePosition } from '../renderer/src/ui/position'
import { createTypeahead, findTypeaheadMatch, foldForTypeahead, nextTypeaheadBuffer, typeaheadPrefixMatch } from '../renderer/src/ui/typeahead'
import { dialogSize, menuFromLegacy } from '../renderer/src/ui/legacy'
import { Button, Tabs, Checkbox, Combobox, RadioGroup, SegmentedControl, Select, Switch } from '../renderer/src/ui/index'

const first = (labels: string[], typed: string) => { const i = findTypeaheadMatch(labels.map((_, k) => k), (k) => labels[k], typed); return i >= 0 ? labels[i] : null }

test('typeahead folds accents, stroked letters and Turkish i (Astryx)', () => {
  assert.ok(typeaheadPrefixMatch('Ánh', 'a') && typeaheadPrefixMatch('Ánh', 'a') && typeaheadPrefixMatch('Ñandú', 'n'))
  for (const [label, typed] of [['Đào', 'd'], ['Łódź', 'l'], ['Øystein', 'o'], ['Ħamrun', 'h']]) assert.ok(typeaheadPrefixMatch(label!, typed!), label)
  assert.ok(typeaheadPrefixMatch('İzmir', 'i') && typeaheadPrefixMatch('Isparta', 'ı'))
  assert.equal(foldForTypeahead('ÅSA'), 'asa')
})
test('typeahead prefers an exact match when the typed letters carry a mark (Astryx)', () => {
  assert.equal(first(['Dung', 'Đào'], 'đ'), 'Đào')
  assert.equal(first(['Ana', 'Ánh'], 'á'), 'Ánh')
  assert.equal(first(['Dung', 'Đào'], 'd'), 'Dung')
})
test('typeahead buffer: repeating a letter cycles, a lone combining mark is ignored', () => {
  assert.equal(nextTypeaheadBuffer('', 's'), 's')
  assert.equal(nextTypeaheadBuffer('s', 's'), 's')
  assert.equal(nextTypeaheadBuffer('s', 'a'), 'sa')
  assert.equal(nextTypeaheadBuffer('', '́'), null)
})
test('createTypeahead jumps to the next label, cycles on a repeated letter, refines, resets after 750ms and skips disabled', () => {
  const labels = ['Alpha', 'Beta', 'Bravo', 'Brick', 'Charlie']
  let cur = -1, hit = -1, t = 0
  const ta = createTypeahead({ labels: () => labels, current: () => cur, onMatch: (i) => { hit = i; cur = i }, isDisabled: (i) => i === 3, now: () => t })
  const key = (k: string) => ta.onKeyDown({ key: k, ctrlKey: false, metaKey: false })
  assert.equal(key('b'), true); assert.equal(hit, 1)
  t += 100; key('b'); assert.equal(hit, 2) // same letter: next match
  t += 100; key('b'); assert.equal(hit, 1) // Brick is disabled: wraps to Beta
  t += 100; key('r'); assert.equal(hit, 2) // "br" refines from the current item
  t += 800; key('c'); assert.equal(hit, 4) // buffer reset
  assert.equal(ta.onKeyDown({ key: 'ArrowDown', ctrlKey: false, metaKey: false }), false)
  assert.equal(ta.onKeyDown({ key: 'a', ctrlKey: false, metaKey: true }), false) // a chord is not typeahead
  t += 800
  assert.equal(ta.onKeyDown({ key: ' ', ctrlKey: false, metaKey: false }) , false) // bare space activates
})

test('rovingTarget: arrows by orientation, Home and End never wrap, disabled skipped (Astryx useListFocus)', () => {
  const v = { orientation: 'vertical' as const, wrap: true }
  assert.equal(rovingTarget('ArrowDown', 2, 3, v), 0)
  assert.equal(rovingTarget('ArrowUp', 0, 3, v), 2)
  assert.equal(rovingTarget('ArrowRight', 0, 3, v), -1)
  const h2 = { orientation: 'horizontal' as const, wrap: false }
  assert.equal(rovingTarget('ArrowRight', 2, 3, h2), -1)
  assert.equal(rovingTarget('ArrowLeft', 1, 3, h2), 0)
  const skip = { ...v, skip: (i: number) => i === 1 }
  assert.equal(rovingTarget('ArrowDown', 0, 3, skip), 2)
  assert.equal(rovingTarget('Home', 2, 3, { ...v, skip: (i) => i === 0 }), 1)
  assert.equal(rovingTarget('End', 0, 3, v), 2)
  assert.equal(rovingTarget('ArrowDown', -1, 3, v), 0)
  assert.equal(rovingTarget('ArrowUp', -1, 3, v), 2)
  assert.equal(rovingTarget('x', 0, 3, v), -1)
  assert.equal(findItemIndex(3, 0, 1, true, () => true), -1) // everything disabled
})
test('tabTarget wraps at both ends and leaves the middle to the browser', () => {
  assert.equal(tabTarget(3, 2, false), 0)
  assert.equal(tabTarget(3, 0, true), 2)
  assert.equal(tabTarget(3, 1, false), null)
  assert.equal(tabTarget(3, 1, true), null)
  assert.equal(tabTarget(3, -1, false), 0) // focus on the container
  assert.equal(tabTarget(3, -1, true), 2)
  assert.equal(tabTarget(0, -1, false), -1) // nothing focusable: keep focus on the container
})

const vp = { vw: 800, vh: 600 }
test('computePosition places on the preferred side, flips when it does not fit, and shifts inside the viewport', () => {
  const a = { left: 100, top: 100, right: 140, bottom: 132 }
  assert.deepEqual(computePosition({ anchor: a, w: 200, h: 100, ...vp }).side, 'bottom')
  const low = { left: 100, top: 540, right: 140, bottom: 572 }
  const flipped = computePosition({ anchor: low, w: 200, h: 200, ...vp })
  assert.equal(flipped.side, 'top'); assert.equal(flipped.y, 540 - 4 - 200)
  const edge = { left: 760, top: 100, right: 796, bottom: 132 }
  assert.equal(computePosition({ anchor: edge, w: 200, h: 100, ...vp }).x, 800 - 200 - 8) // shifted left
  const right = computePosition({ anchor: { left: 700, top: 100, right: 790, bottom: 132 }, w: 200, h: 100, ...vp, side: 'right', offset: 0 })
  assert.equal(right.side, 'left') // no room on the right
  const point = computePosition({ anchor: { left: 790, top: 590, right: 790, bottom: 590 }, w: 200, h: 100, ...vp, offset: 0 })
  assert.ok(point.x + 200 <= 792 && point.y + 100 <= 592) // a context menu at the corner stays on screen
  assert.ok(computePosition({ anchor: low, w: 200, h: 900, ...vp }).maxHeight >= 96)
})

test('Button: icon-only keeps its name, loading is busy but focusable, variants map to classes', () => {
  const icon = html(h(Button, { icon: 'edit', 'aria-label': 'Rename' }))
  assert.match(icon, /aria-label="Rename"/); assert.match(icon, /class="ui-btn secondary icon"/); assert.doesNotMatch(icon, /ui-btn-label/)
  const busy = html(h(Button, { loading: true, variant: 'primary', children: 'Save' }))
  assert.match(busy, /aria-busy="true"/); assert.match(busy, /aria-disabled="true"/); assert.doesNotMatch(busy, / disabled=/); assert.match(busy, /Save/)
  assert.match(html(h(Button, { disabled: true, size: 'sm', children: 'x' })), /<button[^>]*disabled=""[^>]*class="ui-btn secondary sm"|<button[^>]*class="ui-btn secondary sm"[^>]*disabled=""/)
  assert.match(html(h(Button, { variant: 'danger', children: 'Delete' })), /type="button"/)
})
test('SegmentedControl: radiogroup, one tab stop on the selected radio, disabled radios marked', () => {
  const m = html(h(SegmentedControl, { label: 'View', value: 'plan', onChange: () => {}, options: [{ value: 'chat', label: 'Chat' }, { value: 'plan', label: 'Plan' }, { value: 'x', label: 'X', disabled: true }] }))
  assert.match(m, /role="radiogroup" aria-label="View"/)
  assert.equal((m.match(/tabindex="0"/g) ?? []).length, 1)
  assert.match(m, /aria-checked="true"[^>]*data-value="plan"[^>]*tabindex="0"/)
  assert.match(m, /aria-disabled="true"[^>]*data-value="x"/)
  const fallback = html(h(SegmentedControl, { label: 'V', value: 'zzz', onChange: () => {}, options: ['a', 'b'] }))
  assert.match(fallback, /data-value="a"[^>]*tabindex="0"/) // unknown value: the first enabled one is the stop
  const icons = html(h(SegmentedControl, { label: 'V', value: 'a', icons: true, onChange: () => {}, options: [{ value: 'a', label: 'Chat', icon: 'chat' }, { value: 'b', label: 'Plan', icon: 'tasks' }] }))
  assert.match(icons, /aria-label="Chat"/); assert.match(icons, /ui-seg icons/)
})
test('Tabs: tablist with a tab per item, one tab stop on the selected tab, disabled tabs not in the order, aria-controls', () => {
  const m = html(h(Tabs, { label: 'Sections', value: 'b', onChange: () => {}, panelId: 'pnl', tabs: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C', disabled: true }] }))
  assert.match(m, /role="tablist" aria-label="Sections"/)
  assert.equal((m.match(/role="tab"/g) ?? []).length, 3)
  assert.equal((m.match(/tabindex="0"/g) ?? []).length, 1)
  assert.match(m, /aria-selected="true"[^>]*aria-controls="pnl"[^>]*tabindex="0"[^>]*>B</)
  assert.match(m, /disabled=""[^>]*data-value="c"|data-value="c"[^>]*disabled=""/)
  const fb = html(h(Tabs, { label: 'S', value: 'zzz', onChange: () => {}, tabs: [{ value: 'a', label: 'A', disabled: true }, { value: 'b', label: 'B' }] }))
  assert.match(fb, /data-value="b"[^>]*tabindex="0"/) // unknown value: the first enabled tab is the stop
})
test('Checkbox, Switch, RadioGroup use native inputs with the right roles', () => {
  const c = html(h(Checkbox, { checked: false, onChange: () => {}, label: 'Select all' }))
  assert.match(c, /<input[^>]*type="checkbox"/); assert.match(c, /Select all/)
  const s = html(h(Switch, { checked: true, onChange: () => {}, label: 'Notifications' }))
  assert.match(s, /role="switch"/); assert.match(s, /aria-label="Notifications"/); assert.match(s, /checked=""/)
  const r = html(h(RadioGroup, { label: 'Sync', value: 'a', onChange: () => {}, options: ['a', 'b'] }))
  assert.match(r, /role="radiogroup" aria-label="Sync"/)
  const names = new Set([...r.matchAll(/name="([^"]+)"/g)].map((x) => x[1]))
  assert.equal(names.size, 1) // one name: the browser provides the roving Tab stop and arrows
  assert.equal((r.match(/type="radio"/g) ?? []).length, 2)
})
test('Select and Combobox: closed state is an ARIA combobox; an unknown value reads Unknown (value)', () => {
  const s = html(h(Select, { label: 'Model', value: 'fast', options: ['fast', 'deep'], onChange: () => {} }))
  assert.match(s, /role="combobox"/); assert.match(s, /aria-haspopup="listbox"/); assert.match(s, /aria-expanded="false"/); assert.doesNotMatch(s, /aria-controls/); assert.match(s, />fast</)
  const u = html(h(Select, { label: 'Model', value: 'gpt-4o-old', options: ['fast'], onChange: () => {} }))
  assert.match(u, /Unknown \(gpt-4o-old\)/); assert.match(u, /aria-invalid="true"/)
  const c = html(h(Combobox, { label: 'Zone', value: 'gpt-4o-old', options: ['Rome'], onChange: () => {} }))
  assert.match(c, /aria-autocomplete="list"/); assert.match(c, /value="Unknown \(gpt-4o-old\)"/)
  const ids = (x: string) => x.match(/id="([^"]+)"/)![1]
  assert.notEqual(ids(html(h(Select, { label: 'a', value: '', options: ['x'], onChange: () => {} }))), ids(s) + 'z') // ids come from useId, never "undefined"
  assert.doesNotMatch(c, /undefined/)
})

test('legacy adapters: dialog sizes and menu items map across', () => {
  assert.deepEqual([dialogSize('sm'), dialogSize(undefined), dialogSize('lg'), dialogSize('xl')], ['sm', 'md', 'lg', 'lg'])
  const out = menuFromLegacy(['sep', { label: 'A', onSelect() {} }, { label: 'Move', sub: [{ label: 'X', onSelect() {} }] }])
  assert.equal(out[0], 'sep')
  const g = out[2] as { sub: { checked?: boolean }[] }
  assert.equal(g.sub[0]!.checked, false) // legacy sub items were checkbox items
})

test('primitives.css stays on the design-review scale', () => {
  const css = readFileSync(new URL('../renderer/src/ui/primitives.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const decls = css.split(/[;{}]/).map((d) => d.trim())
  for (const d of decls.filter((d) => /^border-radius\s*:/.test(d))) assert.match(d, /^border-radius:\s*(4px|0|var\(--radius-(sm|md|lg|full)\))$/, d)
  for (const d of decls.filter((d) => /^font-size\s*:/.test(d))) assert.match(d, /var\(--t-(11|12|13|15|17|22|28)\)/, d)
  for (const d of decls.filter((d) => /^font-weight\s*:/.test(d))) assert.match(d, /: (400|500|600)$/, d)
  for (const d of decls.filter((d) => /^(padding|margin|gap)[\w-]*\s*:/.test(d))) for (const [, n] of d.matchAll(/(-?\d*\.?\d+)px/g)) assert.ok([0, 2, 4, 8, 12, 16, 24, 32, 48].includes(Math.abs(Number(n))), d)
  for (const d of decls.filter((d) => /^box-shadow\s*:/.test(d))) assert.match(d, /: (none|var\(--overlay-shadow\))$/, 'only the overlay shadow, no glow rings')
  assert.doesNotMatch(css.replace(/@keyframes\s+[\w-]+\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, ''), /\bopacity\s*:(?!\s*1\s*[;}])/, 'no opacity dimming (only `opacity: 1`, which cancels the legacy input rule)')
  assert.doesNotMatch(css, /gradient/)
  assert.doesNotMatch(css.replace(/@keyframes ui-card-in\b/, ''), /@keyframes/, 'reuse the shared spin and fade keyframes (the Chrome-style tab hover card has its own entrance, ui-card-in)')
  for (const d of decls.filter((d) => /^outline\s*:\s*2px/.test(d))) assert.match(d, /var\(--ui-focus\)/)
})
