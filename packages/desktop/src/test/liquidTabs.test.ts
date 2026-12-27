import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const url = (f: string) => new URL(`../renderer/src/${f}`, import.meta.url)
const css = existsSync(url('liquid-tabs.css')) ? readFileSync(url('liquid-tabs.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') : ''
const rules = [...css.matchAll(/(?:^|(?<=[}{;]))\s*([^{}@;]+?)\s*\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }))
const rulesFor = (needle: string) => rules.filter((r) => r.sel.split(',').some((s) => s.includes(needle)))

test('liquid-tabs.css exists, is imported, and every selector is gated on html.glass', () => {
  assert.ok(css.length > 0, 'liquid-tabs.css exists')
  assert.match(readFileSync(url('main.tsx'), 'utf8'), /import '\.\/liquid-tabs\.css'/)
  assert.ok(rules.length > 10)
  for (const r of rules) for (const s of r.sel.split(',').map((x) => x.trim())) assert.match(s, /^(:where\()?html\.glass/, s)
})

test('the tab in front joins the page, as in Chrome: no pill, sheen, rim or lift of its own, in the strip and in your own tab groups', () => {
  for (const r of rulesFor('.top-rail').filter((x) => /\.bs-tab\.on(?![\w-]| \.)/.test(x.sel) && !/\.bs-group|glass-solid|hi-contrast/.test(x.sel))) assert.doesNotMatch(r.body, /background|height|margin|border-radius/, r.sel)
  const rail = readFileSync(url('components/toprail.css'), 'utf8')
  assert.match(rail, /:is\(\.bs-list, \.bs-bot-list, \.bs-ug\) > \.bs-tab\.on, [^{]*\{ height: 35px; margin-bottom: 0;[^}]*background: var\(--bs-bg\)/)
})

test('no blur, no app region, no container-type in the tab skin', () => {
  assert.doesNotMatch(css, /backdrop-filter\s*:\s*blur/)
  assert.doesNotMatch(css, /-webkit-app-region/)
  assert.doesNotMatch(css, /container-type/)
})

test('raised tabs and glass buttons use the control material and the sheen', () => {
  for (const sel of ['.ui-tab[aria-selected', '.xl-tab.on']) {
    const rs = rulesFor(sel).filter((r) => /background-color:\s*var\(--material-control/.test(r.body))
    assert.ok(rs.length, `${sel} sets the control material`)
    assert.ok(rs.some((r) => /--glass-sheen/.test(r.body)), `${sel} uses the sheen`)
  }
  assert.ok(rulesFor('.bs-x').some((r) => /background-color:\s*var\(--material-control/.test(r.body)), 'close button is glass')
})

test('focus ring, Increase Contrast outline, and Reduce Transparency fallback exist', () => {
  assert.ok(rulesFor('.bs-tab:focus-within').some((r) => /--focus-ring-color/.test(r.body)))
  assert.ok(rulesFor('hi-contrast .top-rail .bs-tab.on').some((r) => /outline:/.test(r.body)))
  assert.ok(rulesFor('glass-solid .top-rail .bs-tab.on').length)
  assert.match(css, /prefers-reduced-transparency/)
})

test('glass off: the non-glass tab stylesheets carry no glass rules', () => {
  for (const f of ['components/toprail.css', 'components/browserstrip.css', 'ui/primitives.css']) assert.doesNotMatch(readFileSync(url(f), 'utf8'), /html\.glass/, f)
})

test('Reduce Transparency gives the selected tab a visible keyline (strong border), in every strip', () => {
  for (const sel of ['glass-solid .top-rail .bs-tab.on', "glass-solid .ui-tab[aria-selected='true']", 'glass-solid .xl-tab.on']) assert.ok(rulesFor(sel).some((r) => /outline:\s*1px solid var\(--border-strong\)/.test(r.body)), sel)
  const mq = css.slice(css.indexOf('@media (prefers-reduced-transparency'), css.indexOf('@media (prefers-contrast'))
  assert.match(mq, /\.bs-tab\.on[^}]*\{[^}]*outline:\s*1px solid var\(--border-strong\)/)
})

test('Reduce Transparency class: the focus ring comes after the keyline, so it wins the specificity tie', () => {
  const idx = (pred: (sel: string) => boolean) => rules.findIndex((r) => r.sel.split(',').some((s) => pred(s.trim())))
  const keyline = idx((s) => s === 'html.glass.glass-solid .top-rail .bs-tab.on')
  assert.ok(keyline >= 0)
  for (const f of ['html.glass.glass-solid .top-rail .bs-tab.on:focus-within:has(:focus-visible)', "html.glass.glass-solid .ui-tab[aria-selected='true']:focus-visible", 'html.glass.glass-solid .xl-tab.on:focus-visible']) {
    const i = idx((s) => s === f)
    assert.ok(i > keyline, `${f} is after the keyline`)
    assert.match(rules[i]!.body, /outline:\s*3px solid var\(--focus-ring-color\)/)
  }
  const kx = idx((s) => s === 'html.glass.glass-solid .xl-tab.on' || s.endsWith('.xl-tab.on') && s.startsWith('html.glass.glass-solid') && !s.includes(':focus'))
  assert.ok(kx >= 0)
})

test('a focused selected tab shows the focus ring, not the contrast outline', () => {
  for (const sel of ['hi-contrast .top-rail .bs-tab.on:focus-within:has(:focus-visible)', "hi-contrast .ui-tab[aria-selected='true']:focus-visible", 'hi-contrast .xl-tab.on:focus-visible']) assert.ok(rulesFor(sel).some((r) => /--focus-ring-color/.test(r.body)), sel)
  assert.ok(rulesFor('.xl-tab.on:focus-visible').filter((r) => /--focus-ring-color/.test(r.body)).length >= 2, 'also under prefers-contrast: more')
})
