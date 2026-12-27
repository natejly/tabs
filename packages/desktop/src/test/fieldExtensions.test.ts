import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildFields, createFieldLoader, defaultFieldLoader, matchFields, type FieldEntry, type FieldInfo, type TextareaController } from '../renderer/src/lib/fieldExtensions'
import { createPluginHost, desktopPlugins } from '../renderer/src/lib/pluginHost'
import { ComposerField } from '../renderer/src/components/composer/ComposerField'

const info = (o: Partial<FieldInfo> = {}): FieldInfo => ({ surface: 'composer', kind: 'textarea', ...o })
const entry = (o: Partial<FieldEntry> = {}): FieldEntry => ({ id: 'f', pluginId: 'p', applies: () => true, ...o })
const ctl = (o: Partial<TextareaController> = {}): TextareaController => ({ attach() {}, onKeyDown: () => false, onInput() {}, overlay: () => createElement('i', { className: 'ov' }, 'ghost-text'), ...o })

test('no contribution: nothing matches, applies is never called, results are the same frozen empties', () => {
  assert.equal(matchFields([], info()).length, 0)
  const a = buildFields(matchFields([], info()), createFieldLoader(), info())
  const b = buildFields(matchFields([], info({ surface: 'code' })), createFieldLoader(), info())
  assert.equal(a, b)
  assert.equal(a.wrap, false)
  assert.equal(a.cm.length + a.textarea.length, 0)
})

test('applies gets the right info per host surface, and a throwing applies counts as false', () => {
  const seen: string[] = []
  const e = entry({ applies: (i) => { seen.push(`${i.surface}/${i.kind}/${i.path ?? ''}`); return true } })
  for (const i of [info(), info({ surface: 'coding-composer' }), info({ surface: 'markdown', kind: 'cm', path: 'a.md' }), info({ surface: 'code', path: 'a.ts' })]) matchFields([e], i)
  assert.deepEqual(seen, ['composer/textarea/', 'coding-composer/textarea/', 'markdown/cm/a.md', 'code/textarea/a.ts'])
  assert.equal(matchFields([entry({ applies: () => { throw new Error('x') } })], info()).length, 0)
})

test('a secret field never reaches applies', () => {
  let called = 0
  const e = entry({ applies: () => { called++; return true } })
  assert.equal(matchFields([e], info({ secret: true })).length, 0)
  assert.equal(called, 0)
})

test('loaders resolve once and are cached; a failing loader leaves the field alone', async () => {
  let loads = 0
  const e = entry({ textarea: { load: async () => { loads++; return () => ctl() } } })
  const loader = createFieldLoader()
  assert.equal(loader.peek(e), undefined)
  await Promise.all([loader.load(e), loader.load(e)])
  await loader.load(e)
  assert.equal(loads, 1)
  assert.ok(loader.peek(e)?.textarea)
  const bad = entry({ id: 'bad', textarea: { load: async () => { throw new Error('chunk') } } })
  await loader.load(bad)
  const out = buildFields([bad], loader, info())
  assert.equal(out.textarea.length, 0)
})

test('the factories get the field info, cm for cm fields and textarea controllers for textareas', async () => {
  const loader = createFieldLoader()
  const e = entry({ cm: { load: async () => () => [] }, textarea: { load: async () => () => ctl() } })
  await loader.load(e)
  assert.equal(buildFields([e], loader, info({ kind: 'cm' })).cm.length, 1)
  assert.equal(buildFields([e], loader, info({ kind: 'cm' })).textarea.length, 0)
  assert.equal(buildFields([e], loader, info()).textarea.length, 1)
  assert.equal(buildFields([e], loader, info()).wrap, true)
})

test('the snapshot carries fields as its own list, honours requires, keeps the other lists, and a chat settings row lands', () => {
  const h = createPluginHost()
  h.add({ id: 'base' })
  h.add({ id: 'x', requires: ['base'], fields: [entry()], settings: [{ id: 's', title: 'S', place: 'chat' }], screens: [{ id: 'p', kind: 'panel', slot: 'shell' }], more: { id: 'x', label: 'X' } })
  h.setEnabled('x', true)
  assert.deepEqual(h.snapshot().fields, [])
  assert.equal(h.snapshot().settings.length, 0)
  h.setEnabled('base', true)
  const s = h.snapshot()
  assert.deepEqual(s.fields.map((f) => `${f.pluginId}/${f.id}`), ['x/f'])
  assert.deepEqual(s.settings.map((x) => x.place), ['chat'])
  assert.equal(s.screens.length, 1); assert.equal(s.more.length, 1)
  h.setEnabled('x', false)
  assert.deepEqual(h.snapshot().fields, [])
})

const MARK = '<textarea data-dictate="true" aria-label="Message" rows="1" aria-description="p" placeholder="p"></textarea>' // aria-description is always the whole placeholder, which the box may cut (70806abe6)
const props = { rich: false, value: '', onText() {}, onCaret() {}, onKeyDown() {}, onPaste() {}, ariaLabel: 'Message', placeholder: 'p' }
const field = (extra: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(ComposerField, { ...props, ...extra }))

test('ComposerField without a contribution renders the bare textarea as before', () => {
  assert.equal(field(), MARK)
  assert.equal(field({ editing: true, ariaControls: 'l' }), '<textarea data-dictate="true" aria-label="Message" aria-controls="l" rows="1" aria-description="p" data-editing="" placeholder="p"></textarea>')
})

test('ComposerField with a textarea overlay wraps the textarea and draws the overlay beside it', async () => {
  const e = entry({ textarea: { load: async () => () => ctl() } })
  desktopPlugins.add({ id: 'ov', fields: [e] })
  desktopPlugins.setEnabled('ov', true)
  try {
    const first = field()
    assert.match(first, /^<div class="field-wrap"><textarea /) // wrapped at once, before the loader finished
    assert.doesNotMatch(first, /ghost-text/)
    await defaultFieldLoader.load({ ...e, pluginId: 'ov' }) // the hook's own cache, warmed as its effect would
    const out = field({ editing: true })
    assert.match(out, /^<div class="field-wrap"><textarea [^>]*data-dictate="true"[^>]*aria-label="Message"[^>]*data-editing=""[^>]*><\/textarea><i class="ov">ghost-text<\/i><\/div>$/)
  } finally {
    desktopPlugins.setEnabled('ov', false)
  }
  assert.equal(field(), MARK) // plugin off: bare again
})

test('the plugin index of a fields contribution loads its editor code only through dynamic import', () => {
  const src = readFileSync(new URL('../renderer/src/lib/fieldExtensions.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /^import (?!type)[^\n]*@codemirror/m)
  const host = readFileSync(new URL('../renderer/src/lib/pluginHost.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(host, /@codemirror|from 'react'/)
  assert.doesNotMatch(host, /^import (?!type)[^\n]*fieldExtensions/m)
})

test('the field wrapper cannot break the textarea selectors: they are descendant selectors', () => {
  const rd = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
  const lines = (s: string, re: RegExp) => s.split('\n').filter((l) => re.test(l))
  const sels = [
    ...lines(rd('../renderer/src/glass.css'), /\.composer textarea/),
    ...lines(rd('../renderer/src/components/composer-shell.css'), /\.cshell\.cshell textarea/),
    ...lines(rd('../renderer/src/plugins/claude-code/tab/CodeSessionTab.tsx'), /\.ct-composer textarea/),
  ]
  assert.ok(sels.length >= 3)
  for (const l of sels) assert.doesNotMatch(l, />\s*textarea/, l.slice(0, 80))
  assert.match(rd('../renderer/src/components/composer-shell.css'), /\.field-wrap \{[^}]*position: relative[^}]*display: block[^}]*width: 100%/)
})
