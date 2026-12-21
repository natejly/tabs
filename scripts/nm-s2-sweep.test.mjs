import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { cssFiles, isLinkRule, sweepCss } from './nm-s2-sweep.mjs'

const root = path.resolve(import.meta.dirname, '..', 'packages', 'desktop', 'src', 'renderer', 'src')

test('NM-010: cursor: pointer goes from every rule that is not a link; links, text and resize cursors stay', () => {
  assert.equal(sweepCss('button { cursor: pointer; }\n.a { color: red; }'), '.a { color: red; }')
  assert.equal(sweepCss('.row { color: red; cursor: pointer; }'), '.row { color: red; }')
  assert.equal(sweepCss('.row { cursor: pointer !important; color: red }'), '.row { color: red }')
  assert.equal(sweepCss('.md a { cursor: pointer; }'), '.md a { cursor: pointer; }')
  assert.equal(sweepCss('a[href], .link { cursor: pointer; }'), 'a[href], .link { cursor: pointer; }')
  assert.equal(sweepCss('.link-btn { cursor: pointer; }'), '.link-btn { cursor: pointer; }')
  assert.equal(sweepCss('.splitter { cursor: col-resize; } .f { cursor: text; }'), '.splitter { cursor: col-resize; } .f { cursor: text; }')
  assert.equal(sweepCss('.btn:disabled { cursor: not-allowed; color: gray; }'), '.btn:disabled { color: gray; }', 'a disabled control keeps the arrow')
  assert.equal(isLinkRule('.md a, .x'), false, 'every selector of the list must be a link selector')
})

test('NM-012: scrollbar rules go; scrollbar-width: none stays only on the horizontal strips and the global hide', () => {
  assert.equal(sweepCss('::-webkit-scrollbar { display: none; }\n.a { color: red; }'), '::-webkit-scrollbar { display: none; }\n.a { color: red; }', 'the global hide stays')
  assert.equal(sweepCss('.x::-webkit-scrollbar { display: none; }\n.a { color: red; }'), '.a { color: red; }')
  assert.equal(sweepCss('.a::-webkit-scrollbar, .b { width: 0; }'), '.b { width: 0; }', 'a mixed list loses only the pseudo selector')
  assert.equal(sweepCss('* { scrollbar-width: none; }'), '* { scrollbar-width: none; }')
  assert.equal(sweepCss('.rail-scroll { overflow-y: auto; scrollbar-width: none; }'), '.rail-scroll { overflow-y: auto; }')
  assert.equal(sweepCss('.bs-list { overflow-x: auto; scrollbar-width: none; }'), '.bs-list { overflow-x: auto; scrollbar-width: none; }')
  assert.equal(sweepCss('.top-rail .bs-scroll { scrollbar-width: none; }'), '.top-rail .bs-scroll { scrollbar-width: none; }')
  assert.equal(sweepCss('.lib-pane-actions .lib-chips { scrollbar-width: none; }'), '.lib-pane-actions .lib-chips { scrollbar-width: none; }')
})

test('NM-013: no transform, scale or translate inside an :active rule', () => {
  assert.equal(sweepCss('.btn:active:not(:disabled) { scale: 0.97; color: red; }'), '.btn:active:not(:disabled) { color: red; }')
  assert.equal(sweepCss('.rail-tile:active { scale: 0.94; }'), '')
  assert.equal(sweepCss('.dp-row:active { transform: scale(0.97); }'), '')
  assert.equal(sweepCss('.btn:hover { translate: 0 1px; }'), '.btn:hover { translate: 0 1px; }', 'only :active is a press')
})

test('NM-013: hover backgrounds on rows, items, cards and tiles go; menu items, resets and other selectors stay', () => {
  assert.equal(sweepCss('.lib-card:hover { background: var(--surface-hover); }\n.x { color: red; }'), '.x { color: red; }')
  assert.equal(sweepCss('.set-row:hover { background-color: red; color: blue; }'), '.set-row:hover { color: blue; }')
  assert.equal(sweepCss('.pane-row:hover { background: transparent; }'), '.pane-row:hover { background: transparent; }', 'a reset of another rule stays')
  assert.equal(sweepCss('.ui-menu-item:hover { background: var(--sel-bg); }'), '.ui-menu-item:hover { background: var(--sel-bg); }')
  assert.equal(sweepCss('.palette-list li:hover { background: red; }'), '.palette-list li:hover { background: red; }')
  assert.equal(sweepCss('.btn:hover { background: red; }'), '.btn:hover { background: red; }', 'buttons are NM-F1')
  assert.equal(sweepCss('.row.sel, .row:hover { background: red; }'), '.row.sel { background: red; }', 'the selected state keeps its fill')
  assert.equal(sweepCss('.row.sel, .row:hover { background: red; color: blue; }'), '.row.sel { background: red; color: blue; }\n.row:hover { color: blue; }')
})

test('keyframes and custom properties are left alone, and the sweep is idempotent', () => {
  const css = '@keyframes k { from { cursor: pointer; } }\n:root { --c: pointer; }\n.a { cursor: pointer; }'
  const once = sweepCss(css)
  assert.equal(once, '@keyframes k { from { cursor: pointer; } }\n:root { --c: pointer; }')
  assert.equal(sweepCss(once), once)
})

test('comments are kept whole, and rules stay on their own lines', () => {
  assert.equal(sweepCss('.a { color: red; } /* c */ .b { cursor: pointer; }'), '.a { color: red; } /* c */\n')
  assert.equal(
    sweepCss('/* keep me */\n.row:hover { background: red; }\n/* other */\n.z{color:red}'),
    '/* keep me */\n\n/* other */\n.z{color:red}',
  )
  assert.equal(sweepCss('/* note */\n.a { cursor: pointer; color: red; }\n.b { x: y; }'), '/* note */\n.a { color: red; }\n.b { x: y; }', 'a rewrite keeps the comment and the newline')
  assert.equal(sweepCss('.q { a: b; }\n/* n */\n.row.sel, .row:hover { background: red; color: blue; }'), '.q { a: b; }\n/* n */\n.row.sel { background: red; color: blue; }\n.row:hover { color: blue; }')
  assert.equal(sweepCss('.a { c: d; }\n.b { cursor: pointer; }\n.c { e: f; }'), '.a { c: d; }\n.c { e: f; }', 'a plain delete leaves no gap')
  for (const css of ['/* keep me */\n.row:hover { background: red; }\n/* other */\n.z{color:red}', '.a { color: red; } /* c */ .b { cursor: pointer; }']) {
    const out = sweepCss(css)
    assert.equal((out.match(/\/\*/g) ?? []).length, (out.match(/\*\//g) ?? []).length, 'every comment opener has its closer')
    assert.equal(sweepCss(out), out, 'idempotent')
  }
})

test('no CSS file has a comment that opens inside a comment', () => {
  for (const f of cssFiles(root)) {
    const s = fs.readFileSync(f, 'utf8')
    for (const c of s.matchAll(/\/\*([\s\S]*?)\*\//g)) assert.ok(!/(^|\s)\/\*/.test(c[1]),`${path.relative(root, f)}: nested comment opener near "${c[1].slice(0, 40)}"`)
  }
})

test('the tree is swept: the script has nothing left to change', () => {
  const left = cssFiles(root).filter((f) => { const s = fs.readFileSync(f, 'utf8'); return sweepCss(s) !== s }).map((f) => path.relative(root, f))
  assert.deepEqual(left, [], 'run: node scripts/nm-s2-sweep.mjs')
})

test('the root rules: arrow everywhere, the hand on links only, a press fill token', () => {
  const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8')
  assert.match(styles, /^html \{ cursor: default; \}/m)
  assert.doesNotMatch(styles, /^button \{ cursor: pointer/m)
  assert.equal((styles.match(/--fill-press:/g) ?? []).length, 2, 'dark and light')
  assert.match(fs.readFileSync(path.join(root, 'ui', 'primitives.css'), 'utf8'), /a\[href\], \.link, \.link-btn, \.md a \{ cursor: pointer; \}/)
  const motion = fs.readFileSync(path.join(root, 'motion.css'), 'utf8')
  assert.match(motion, /:active:not\(:disabled\) \{\s*background-image: linear-gradient\(var\(--fill-press\), var\(--fill-press\)\);\s*transition: none;/)
})
