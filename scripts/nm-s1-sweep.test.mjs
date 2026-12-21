import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { convertColors, cssFiles, definedTokens, keepsOutlineNone, sweepCss, tokenForPx, unmappedColors } from './nm-s1-sweep.mjs'
import * as sweepModule from './nm-s1-sweep.mjs' // by namespace, so a parent without sweepFontShorthand fails the test and not the whole file

const root = path.resolve(import.meta.dirname, '..', 'packages', 'desktop', 'src', 'renderer', 'src')
const sweep = (css, defined) => sweepCss(css, 'x.css', new Set(defined ?? ['--control-border-hc']))

test('NM-002: --fs-* and px/em literals become the --t-* steps', () => {
  assert.equal(sweep('.a { font-size: var(--fs-1); }'), '.a { font-size: var(--t-13); }')
  assert.equal(sweep('.a { font-size: var(--fs-3, 11px); }'), '.a { font-size: var(--t-15); }')
  for (const [px, t] of [[9, 10], [10, 10], [11, 11], [11.5, 11], [12.5, 12], [13.5, 13], [14, 13], [16, 17],[18, 17], [20, 22], [28, 26]]) assert.equal(tokenForPx(px), `var(--t-${t})`, `${px}px`)
  assert.equal(sweep('.a { font-size: 14px; }'), '.a { font-size: var(--t-13); }')
  assert.equal(sweep('.a { font-size: 0.88em; }'), '.a { font-size: var(--t-12); }')
  assert.equal(sweep('.a { font-size: var(--prompt-fs, 15px); }'), '.a { font-size: var(--prompt-fs, var(--t-15)); }')
})

test('NM-002: weights, tracking and uppercase', () => {
  assert.equal(sweep('.a { font-weight: 700; }'), '.a { font-weight: 400; }', '700 goes to 600, then a non-title drops to 400')
  assert.equal(sweep('.a-title { font-weight: 700; }'), '.a-title { font-weight: 600; }')
  assert.equal(sweep('.row { font-weight: 600; }'), '.row { font-weight: 400; }')
  assert.equal(sweep('.page-title { font-weight: 600; }'), '.page-title { font-weight: 600; }')
  assert.equal(sweep('.md strong { font-weight: 600; }'), '.md strong { font-weight: 600; }')
  assert.equal(sweep('.btn { font-weight: 500; }'), '.btn { font-weight: 400; }')
  assert.equal(sweep('.badge { letter-spacing: .04em; color: red; text-transform: uppercase; }'), '.badge { color: red; }')
  assert.equal(sweep('.a { letter-spacing: 0; }'), '.a { letter-spacing: 0; }')
})

test('NM-062: local focus rings go, the system ring and state outlines stay or widen', () => {
  assert.equal(sweep('.a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; color: red; }'), '.a:focus-visible { color: red; }')
  assert.equal(sweep('.a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }\n.b { color: red; }'), '\n.b { color: red; }', 'a rule that empties out is dropped')
  assert.equal(sweep('.a:focus-within { outline: 3px solid var(--focus-ring-color); }'), '.a:focus-within { outline: 3px solid var(--focus-ring-color); }', 'the system ring is not touched')
  assert.equal(sweep('.a.drop-over { outline: 2px dashed var(--info); outline-offset: -2px; }'), '.a.drop-over { outline: 3px dashed var(--accent); outline-offset: -2px; }')
  assert.equal(sweep('.card { outline: none; color: red; }'), '.card { color: red; }')
  assert.equal(sweep('.ab-input { outline: none; }'), '.ab-input { outline: none; }', 'a field in a bordered container keeps it')
  assert.equal(sweep('.a:focus-visible { outline: none; }'), '.a:focus-visible { outline: none; }', 'a :focus replacement keeps it')
  assert.equal(sweep('.lp { outline: none; }'), '.lp { outline: none; }', 'a programmatic-focus container keeps it')
  assert.ok(keepsOutlineNone('html.glass [role^="menuitem"]:hover, html.glass [role^="menuitem"]:focus-visible'))
  assert.ok(!keepsOutlineNone('.card'))
})

test('NM-062: opacity dims become label colours and fills; decorative marks and keyframes keep opacity', () => {
  assert.equal(sweep('.b:disabled { opacity: .45; cursor: default; }'), '.b:disabled { cursor: default; color: var(--label-3); }')
  assert.equal(sweep('.btn:disabled { opacity: .45; }'), '.btn:disabled { color: var(--label-3); background-color: var(--fill-disabled); }')
  assert.equal(sweep("input[type='checkbox']:disabled { opacity: .45; }"), "input[type='checkbox']:disabled { accent-color: var(--ctl-accent-off); }")
  assert.equal(sweep('.note { opacity: .7; }'), '.note { color: var(--label-2); }')
  assert.equal(sweep('.note { opacity: .4; }'), '.note { color: var(--label-3); }')
  assert.equal(sweep('.note { color: var(--text); opacity: .7; }'), '.note { color: var(--label-2); }')
  assert.equal(sweep('.note { color: var(--text-3); opacity: .7; }'), '.note { color: var(--text-3); }', 'already tertiary text: just drop the dim')
  assert.equal(sweep('.note { color: var(--bad); opacity: .5; }'), '.note { color: color-mix(in srgb, var(--bad) 50%, transparent); }')
  assert.equal(sweep('.note { opacity: .9; }\n.k { color: red; }'), '\n.k { color: red; }', 'a faint dim is dropped, and the rule with it when nothing is left')
  assert.equal(sweep('.x-x.ui-btn { opacity: .45; transition: opacity 1s; }'), '.x-x.ui-btn { transition: color 1s; color: var(--label-3); }')
  assert.equal(sweep('.setup-primary:hover:not(:disabled) { opacity: .88; }'), '.setup-primary:hover:not(:disabled) { background: var(--accent-hover); }')
  const keep = '.dot.thinking { opacity: .5; }\n.a::after { opacity: .6; }\n.cg-grip { opacity: .7; }\n@keyframes k { from { opacity: .1; } to { opacity: 1; } }\n.fade-in { opacity: .5; }'
  assert.equal(sweep(keep), keep)
})

test('NM-007: literal colours become tokens; the fallback goes when the token exists; custom properties stay', () => {
  assert.equal(sweep('.a { color: #fff; background: #000; }'), '.a { color: var(--white); background: var(--black); }')
  assert.equal(sweep('.a { color: #FBF9F4; }'), '.a { color: var(--paper-warm); }')
  assert.equal(sweep('.a { box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36); }'), '.a { box-shadow: 0 8px 24px color-mix(in srgb, var(--black) 36%, transparent); }')
  assert.equal(sweep('.a { background: rgb(255 255 255 / .12); }'), '.a { background: color-mix(in srgb, var(--white) 12%, transparent); }')
  assert.equal(sweep('.a { box-shadow: var(--shadow-pop, 0 4px 16px rgba(0,0,0,.18)); }', ['--shadow-pop']), '.a { box-shadow: var(--shadow-pop); }')
  assert.equal(sweep('.a { color: var(--control-border-hc, #727272); }'), '.a { color: var(--control-border-hc); }')
  assert.equal(sweep('.a { background: var(--danger, #d23); }'), '.a { background: var(--danger, var(--bad)); }', '--danger is not defined, so its #d23 fallback maps to --bad')
  assert.equal(sweep('.a { background: color-mix(in srgb, #1a73e8 16%, transparent); }'), '.a { background: color-mix(in srgb, var(--sheet-accent) 16%, transparent); }')
  assert.equal(sweep('.a { background: rgb(var(--g-bg-rgb) / .92); }'), '.a { background: color-mix(in srgb, var(--g-bg) 92%, transparent); }')
  assert.equal(sweep('.a { background: rgb(var(--g-bg-rgb) / calc(.30 * var(--glass-k))); }'), '.a { background: color-mix(in srgb, var(--g-bg) calc(100% * (.30 * var(--glass-k))), transparent); }')
  assert.equal(sweep('.a { mask-image: linear-gradient(to right, #000 calc(100% - 16px), transparent); }'), '.a { mask-image: linear-gradient(to right, var(--black) calc(100% - 16px), transparent); }')
  const def = ':root { --x: #123456; --y: rgba(1, 2, 3, .4); }'
  assert.equal(sweep(def), def, 'a token definition is data')
  assert.deepEqual(unmappedColors('.a { color: #123456; background: var(--ok); }'), ['color: #123456'])
  assert.equal(convertColors('#00000040'), 'color-mix(in srgb, var(--black) 25.1%, transparent)')
})

test('NM-062: 1px borders and rings take the hairline', () => {
  assert.equal(sweep('.a { border: 1px solid var(--border); border-bottom: 1px dashed red; border-left: 2px solid red; }'), '.a { border: var(--hairline) solid var(--border); border-bottom: var(--hairline) dashed red; border-left: 2px solid red; }')
  assert.equal(sweep('.a { border-width: 1px; box-shadow: 0 0 0 1px var(--border), inset 0 0 0 1px var(--x), 0 0 0 3px red; }'), '.a { border-width: var(--hairline); box-shadow: 0 0 0 var(--hairline) var(--border), inset 0 0 0 var(--hairline) var(--x), 0 0 0 3px red; }')
  assert.equal(sweep('.a { padding: calc(var(--s-1) + 1px); }'), '.a { padding: calc(var(--s-1) + 1px); }')
})

test('!important is set aside, rewritten and put back (review NM-S1-1 item 6)', () => {
  assert.equal(sweep('.a { opacity: 0.5; color: red !important; }'), '.a { color: color-mix(in srgb, red 50%, transparent) !important; }')
  assert.equal(sweep('.a { opacity: .7 !important; }'), '.a { color: var(--label-2) !important; }')
  assert.equal(sweep('.b:disabled { opacity: .45 !important; color: var(--text); }'), '.b:disabled { color: var(--label-3); }')
  assert.equal(sweep('.a { font-size: 14px !important; }'), '.a { font-size: var(--t-13) !important; }')
  assert.equal(sweep('.a { font-weight: 600 !important; }'), '.a { font-weight: 400 !important; }')
  assert.equal(sweep('.a-title { font-weight: 700 !important; }'), '.a-title { font-weight: 600 !important; }')
  assert.equal(sweep('.a { border: 1px solid #fff !important; }'), '.a { border: var(--hairline) solid var(--white) !important; }')
  assert.equal(sweep('.a { letter-spacing: .1em !important; color: red; }'), '.a { color: red; }')
  const once = sweep('.a { opacity: 0.5; color: red !important; font-size: 14px !important; }')
  assert.equal(sweep(once), once)
  assert.ok(!/important\s+\d|important [^;]/.test(once), 'no !important inside a value')
})

test('the font shorthand gets the weight and size rules (review NM-S1-1 item 6)', () => {
  assert.equal(sweep('.a { font: 600 var(--fs-1)/14px var(--font); }'), '.a { font: 400 var(--t-13)/14px var(--font); }')
  assert.equal(sweep('.row-name { font: 600 11px/16px var(--font); }'), '.row-name { font: 600 var(--t-11)/16px var(--font); }')
  assert.equal(sweep('.a { font: bold 14px var(--font) !important; }'), '.a { font: 400 var(--t-13) var(--font) !important; }')
  assert.equal(sweep('.a-title { font: italic 700 16px/1.2 var(--font); }'), '.a-title { font: italic 600 var(--t-17)/1.2 var(--font); }')
  assert.equal(sweep('.a { font: 12px/1.4 var(--mono); }'), '.a { font: var(--t-12)/1.4 var(--mono); }')
  assert.equal(sweep('.a { font: inherit; }'), '.a { font: inherit; }')
  assert.equal(sweep('.a { font: calc(var(--code-fs, 13px) - 1px)/1.5 var(--mono); }'), '.a { font: calc(var(--code-fs, 13px) - 1px)/1.5 var(--mono); }', 'a calc() size is the user variable and stays')
  assert.equal(sweepModule.sweepFontShorthand('400 var(--t-13)/16px var(--font)', '.a'), '400 var(--t-13)/16px var(--font)')
})

test('the sweep is idempotent and keeps comments, at-rules and selectors', () => {
  const css = '/* head { color: red } */\n@import "x.css";\n.a, .b > .c:hover { font-size: 14px; border: 1px solid #fff; /* keep */ opacity: .5; }\n@media (min-width: 1px) { .d { font-weight: 600; } }\n.e { content: "{ opacity: .5 }"; }\n'
  const once = sweep(css)
  assert.equal(sweep(once), once)
  assert.ok(once.startsWith('/* head { color: red } */\n@import "x.css";\n.a, .b > .c:hover {'))
  assert.ok(once.includes('/* keep */') && once.includes('.e { content: "{ opacity: .5 }"; }'))
  assert.ok(once.includes('@media (min-width: 1px) { .d { font-weight: 400; } }'))
})

test('the renderer stylesheets are already swept: re-run `node scripts/nm-s1-sweep.mjs` after a merge that brings new CSS', () => {
  const files = cssFiles(root)
  const defined = definedTokens(files)
  const stale = []
  const loose = []
  for (const f of files) {
    const rel = path.relative(root, f)
    if (rel === 'tokens-art.css') continue
    const src = fs.readFileSync(f, 'utf8')
    if (sweepCss(src, rel, defined) !== src) stale.push(rel)
    for (const u of unmappedColors(src)) loose.push(`${rel}: ${u}`)
  }
  assert.deepEqual(stale, [])
  assert.deepEqual(loose, [], 'a literal colour with no token: add it to tokens-art.css and to HEX or RGB in the script')
})

test('tokens-art.css defines every token the sweep maps to', () => {
  const art = fs.readFileSync(path.join(root, 'tokens-art.css'), 'utf8')
  const script = fs.readFileSync(path.join(import.meta.dirname, 'nm-s1-sweep.mjs'), 'utf8')
  const global = new Set(definedTokens(cssFiles(root)))
  for (const m of script.matchAll(/'var\((--[\w-]+)\)'/g)) assert.ok(global.has(m[1]) || art.includes(m[1] + ':'), `${m[1]} is not defined`)
})
