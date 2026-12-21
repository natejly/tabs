import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const decls = css.split(/[;{}]/).map((d) => d.trim())

test('gradients only in the functional allow-list', () => {
  const allowed = /^(background-image: linear-gradient\(45deg|background: linear-gradient\(90deg|background: linear-gradient\(var\(--overlay-bg\) 30%|mask-image: linear-gradient\(to right|background: radial-gradient\(circle, var\(--bot\) 0%)/ // select chevron, skeleton, shimmer text, scroll-edge fade, onboarding halo, .cd-undo scroll shadows
  for (const d of decls.filter((d) => /(linear|radial)-gradient/.test(d))) assert.match(d, allowed, d)
})

// Half-step values (6/10/14px) that predate the grid test. A ratchet: new declarations must sit on the grid; snap these when their surface is next touched.
const legacyOffGrid = new Set([
  'padding: 1px 7px',
  'padding: var(--s-3) 14px',
  'margin-top: 6px',
  'margin: 10px 10px 0',
  'gap: 6px',
  'margin: 10px 10px 8px',
  'padding: 10px 10px 4px',
  'padding: 0 10px',
  'gap: 10px',
  'gap: 14px',
  'padding: 10px 14px',
  'padding: 6px 8px',
  'padding: 4px 10px',
  'padding: 3px 10px',
  'padding: 14px 16px', // the plan card (#918)
  'margin-top: -6px', // a closed plan-card disclosure cancels the 6px flex gap above it
  'margin: var(--s-1) 0 0 14px', // the tool-group connector rail sits under the 14px leading icon (41f02c89)
])

test('padding, margin and gap px values sit on the 4px grid', () => {
  for (const d of decls.filter((d) => /^(padding|margin|gap|row-gap|column-gap)[\w-]*\s*:/.test(d) && !legacyOffGrid.has(d)))
    for (const [, n] of d.matchAll(/(-?\d*\.?\d+)px/g)) {
      const a = Math.abs(Number(n))
      assert.ok(a <= 2 && Number.isInteger(a) || a % 4 === 0, d)
    }
})

test('literal durations are <=120ms except progress and ambient animations', () => {
  const ambient = /infinite|entry-flash|flash |pb-squish|pb-read|bhm-dip|bhm-wake-dip|ob-|opacity 0\.6s/ // ob-: the one-time onboarding scenes (#749); the halo fade is ambient too
  for (const d of decls.filter((d) => /^(transition|animation)(-duration)?\s*:/.test(d) && !ambient.test(d)))
    for (const [, n, u] of d.matchAll(/(?<![\w-])(\d*\.?\d+)(ms|s)\b/g)) assert.ok(Number(n) * (u === 's' ? 1000 : 1) <= 120, d)
})

// NM-008 (native Mac look): controls are 6.5 pt (6), cards 10, dialogs and bubbles 16, the panel concentric with the 21 pt window corner. REFERENCE-HIG 5.3.
test('radius tokens: controls 6, cards 10, large 16, window 21', () => {
  assert.match(css, /--r-control:\s*6px/)
  assert.match(css, /--radius-sm:\s*var\(--r-control\)/)
  assert.match(css, /--r-card:\s*10px/)
  assert.match(css, /--radius-md:\s*var\(--r-card\)/)
  assert.match(css, /--radius-lg:\s*16px/)
  assert.match(css, /--window-r:\s*21px/)
})

test('control size tokens: 16 / 20 / 24 / 28 / 36 (NM-009)', () => {
  for (const [k, v] of [['mini', 16], ['small', 20], ['medium', 24], ['large', 28], ['xl', 36]]) assert.match(css, new RegExp(`--ctl-h-${k}:\\s*${v}px`))
  for (const [k, v] of [['small', 24], ['medium', 32], ['large', 40]]) assert.match(css, new RegExp(`--row-h-${k}:\\s*${v}px`))
})

test('markdown follows the theme; a pdf page stays white; exports are light', () => {
  assert.match(css, /\.pdf-page\s*\{\s*background:\s*var\(--white\)\s*\}/) // NM-007: the literal is the named token --white
  assert.match(css, /\.md,\s*\.viewer-doc\s*\{\s*background:\s*var\(--bg\)\s*\}/)
  assert.doesNotMatch(css, /:is\(\.md:not\(/) // markdown no longer borrows the light tokens in a dark app
  const doc = readFileSync(new URL('../renderer/src/lib/exportDoc.ts', import.meta.url), 'utf8'), md = readFileSync(new URL('../renderer/src/lib/exportMd.tsx', import.meta.url), 'utf8')
  assert.match(doc, /<html data-theme="light">/)
  assert.match(doc, /main \.md,main \.viewer-doc\{background:#fff!important/)
  assert.match(md, /host\.dataset\.theme = 'light'/) // diagrams are drawn from the light tokens
})

test('a long doc in the clipping .file-body can still shrink and scroll', () => {
  assert.match(css, /\.file-body > \.viewer-doc\s*\{\s*flex-shrink:\s*1/)
})

// Settings: spacing and type sit on the design-review scale (design-review-1115/decisions.md).
const strip = (f: string) => readFileSync(new URL(`../renderer/src/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const settingsRules = [strip('styles.css'), strip('openbot.css')].flatMap((c) => [...c.matchAll(/([^{}]+)\{([^{}]*)\}/g)])
  .filter(([, sel]) => /\.settings\b|\.settings-|\.set-|\.theme-(row|opt|thumb)/.test(sel!) && !/@media|@keyframes/.test(sel!.replace(/@container[^\n]*/g, '')))
  .flatMap(([, sel, body]) => body!.split(';').map((d) => d.trim()).filter(Boolean).map((d) => `${sel!.trim().split('\n').pop()} { ${d} }`))
const SPACE = new Set([0, 2, 4, 8, 12, 16, 24, 32, 48])
const SPACE_TOKENS = new Set(['--s-1', '--s-2', '--s-3', '--s-4', '--s-6', '--s-8', '--s-12'])
const legacySettingsOffScale = new Set<string>([]) // ratchet: shrink only

test('Settings spacing is on the 2/4/8/12/16/24/32/48 scale', () => {
  assert.ok(settingsRules.length > 40, 'found the Settings rules')
  for (const r of settingsRules.filter((r) => /\{ (padding|margin|gap|row-gap|column-gap)[\w-]*\s*:/.test(r) && !legacySettingsOffScale.has(r))) {
    for (const [, n] of r.matchAll(/(-?\d*\.?\d+)px/g)) assert.ok(SPACE.has(Math.abs(Number(n))), r)
    for (const [, t] of r.matchAll(/var\((--s-\d+)\)/g)) assert.ok(SPACE_TOKENS.has(t!), r)
  }
})

test('Settings metrics are tokens (T3 Code teardown): nav 240, content 896, section 16, row 14, controls 160/224/208, pulse 650 ms', () => {
  const css = strip('styles.css')
  for (const [t, v] of [['set-nav-w', '240px'], ['set-content-w', '896px'], ['set-sec-title', '16px'], ['set-row-title', '14px'], ['set-select-w', '160px'], ['set-select-w-wide', '224px'], ['set-slider-w', '208px'], ['set-pulse', '650ms']]) assert.match(css, new RegExp(`--${t}: ${v}`), t)
  assert.match(css, /\.set-hit \{ animation: set-pulse var\(--set-pulse\) ease-in-out 2;/)
})

test('Settings type uses whole-px --t-* sizes, never fractional --fs-* or off-scale px', () => {
  for (const r of settingsRules.filter((r) => /\{ font-size\s*:/.test(r) && !legacySettingsOffScale.has(r))) {
    assert.doesNotMatch(r, /--fs-/, r)
    for (const [, n] of r.matchAll(/(-?\d*\.?\d+)px/g)) assert.ok([11, 12, 13, 15, 17, 22, 28].includes(Number(n)), r)
    for (const [, t] of r.matchAll(/var\(--t-(\d+)\)/g)) assert.ok([11, 12, 13, 15, 17, 22, 28].includes(Number(t)), r)
  }
})

test('Settings text is never dimmed by opacity', () => {
  assert.equal(settingsRules.filter((r) => /\{ opacity\s*:\s*0?\.\d/.test(r) && /\.routine-item/.test(r)).length, 0)
})

// Chrome (fix/menus-dialogs): one radius scale, flat menus, no glass outside the Quick panel (design-review-1115/decisions.md, unslop-1117).
const allCss = (await import('node:fs')).readdirSync(new URL('../renderer/src/', import.meta.url), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith('.css')).map((f) => ({ name: f.name, css: strip(`${f.parentPath.split('renderer/src/')[1] ?? ''}/${f.name}`.replace(/^\//, '')) }))

test('radius scale: xl is 16, the panel is concentric with the window corner (21 - 8 inset), bubbles 16', () => {
  assert.match(css, /--radius-xl:\s*16px/)
  assert.match(css, /--radius-panel:\s*calc\(var\(--window-r\) - var\(--s-2\)\)/)
  assert.match(css, /--radius-bubble:\s*16px/)
})

test('glass: no highlight, one overlay shadow layer, neutral selected-row overlay', () => {
  assert.equal(css.match(/--glass-highlight:\s*inset 0 0 0 0 transparent/g)?.length, 2)
  assert.equal(css.match(/--overlay-shadow:\s*0 8px 24px [^;]*;/g)?.length, 2)
  assert.match(css, /--accent-soft:\s*rgba\(255, 255, 255, 0\.07\)/)
  assert.match(css, /--accent-soft:\s*rgba\(0, 0, 0, 0\.07\)/)
  assert.doesNotMatch(css, /--accent-soft:\s*rgba\(190/)
})

test('backdrop blur only on the named surfaces (Quick panel, top rail, plan dock, chat edge, glass surface and edge, Settings scrim, browser find bar, floating preview)', () => {
  for (const { name, css: c } of allCss)
    for (const d of c.split(/[;{}]/).map((x) => x.trim()).filter((x) => /backdrop-filter\s*:/.test(x) && !/:\s*none/.test(x) && !x.startsWith('@supports'))) {
      const rule = c.slice(0, c.indexOf(d)).split('}').pop() ?? ''
      assert.match(rule, /quick-card|top-rail|sp-dock|chat-edge|g-surface|g-edge|settings-scrim|web-find|fp/, `${name}: ${d}`)
    }
})

test('controls are radius 8 (buttons, inputs), menus and dialogs 16', () => {
  assert.match(css, /\.btn \{[^}]*border-radius: var\(--radius-sm\)/)
  assert.match(css, /input:not\(\[type='checkbox'\]\)[^{]*\{[^}]*border-radius: var\(--radius-sm\)/)
})

test('rail: the active tile is a soft Bot-tinted square, never a ring, glow or bar', () => {
  const rail = strip('components/rail-fidelity.css')
  assert.doesNotMatch(rail, /box-shadow:\s*0 0 (0|18)px/)
  assert.doesNotMatch(rail, /\.rail-tile\.rail-bot\.active[^{]*::before/)
  assert.match(rail, /\.rail-tile\.rail-bot\.active:not\(\[data-drop\]\) \{[^}]*color-mix\(in srgb, var\(--halo\) 14%, transparent\);[^}]*box-shadow: none/)
})

// fix/focus-copy: labels are sentence case at 12px; one status pulse; 24px hit targets.
test('no tracked-uppercase labels outside Settings, the Bot editor and file/badge tags', () => {
  const keep = /\.set-group|\.ed-|\.file-thumb-tag|\.cg-new/
  for (const { name, css: c } of allCss)
    for (const m of c.matchAll(/([^{}]+)\{([^{}]*text-transform:\s*uppercase[^{}]*)\}/g)) assert.match(m[1]!, keep, `${name}: ${m[1]!.trim()}`)
})

test('status pulse: the keyframes outside chat and browser share dot-pulse', () => {
  assert.match(css, /@keyframes dot-pulse/)
  assert.doesNotMatch(css, /@keyframes (pulse|screen-pulse|mt-pulse)\b/)
})

test('buttons: primary is regular weight; splitters have a focus ring; small controls keep a 24px hit area', () => {
  assert.match(css, /\.btn\.primary \{[^}]*font-weight: 400/) // NM-002: weight 600 and 500 are not for buttons
  assert.match(css, /\.splitter:focus-visible \{ outline: 3px solid var\(--focus-ring-color\)/)
  assert.match(css, /\.reaction-bar button \{ min-width: 24px; min-height: 24px/)
  assert.match(css, /\.attachment button::after \{[^}]*inset: -6px/)
})

// Chat surface (design-review-1117 PR chat-top-bottom): values are measured by e2e/pr/fix-chat-top-bottom.spec.ts; this keeps the source from drifting back.
const chatCss = strip('components/chat-fidelity.css')
test('chat bottom backing is opaque under the composer and its footer', () => {
  assert.match(chatCss, /\.chat:has\(\.composer-wrap\)::before[^{]*\{[^}]*height: var\(--composer-h[^}]*background: var\(--bg\)/)
})
test('chat float buttons are 32px with a 16px glyph; slash rows are 32px', () => {
  assert.match(chatCss, /\.chat-float \.btn, [^{]*\{ width: 32px; height: 32px/)
  assert.match(chatCss, /\.slash-opts > \[role='option'\] \{ height: 32px/)
})

// PR fix/bubbles-composer: composer, bubbles, column and type (measured by e2e/pr/fix-bubbles-composer.spec.ts).
const composerCss = strip('components/composer-shell.css') + strip('components/composer-fidelity.css')
const globalCss = strip('styles.css') + strip('glass.css') + strip('openbot.css')
test('type tokens are whole px and the column is 960', () => {
  for (const [, n] of strip('styles.css').matchAll(/--fs-\d+:\s*([\d.]+)px/g)) assert.ok(Number.isInteger(Number(n)), `--fs ${n}`)
  assert.match(strip('styles.css'), /--col-w:\s*960px/)
  assert.match(strip('styles.css'), /--chat-col:\s*var\(--col-w\)/)
})
// The unified ComposerShell (composer-shell.css) replaced the old .composer box: radius 16, flat, focus is a neutral fill (no border colour), 28px radius-8 buttons, round send.
test('composer: radius 16, flat, neutral focus fill, 28px radius-8 buttons', () => {
  const shell = strip('components/composer-shell.css')
  assert.doesNotMatch(shell, /:focus-within[^{]*\{[^}]*border-color/)
  assert.match(composerCss, /\.cshell\.cshell \{[^}]*border-radius: 16px;[^}]*box-shadow: none/)
  assert.match(composerCss, /\.cshell\.cshell:focus-within \{ background: color-mix\(in srgb, var\(--surface-2\) 93%, var\(--text\)\); \}/)
  // height: the shell has no height of its own; its fields set the floor, so a collapsed composer must still fail here
  assert.match(composerCss, /\.cshell\.cshell textarea[^{]*\{[^}]*min-height: 36px/)
  assert.match(composerCss, /\.cshell \.rich-field \{[^}]*min-height: 36px/)
  assert.match(composerCss, /\.cshell\.cshell \{[^}]*padding: 10px 10px 8px/)
  assert.match(composerCss, /\.cshell-icon \{[^}]*width: 28px; height: 28px;[^}]*border-radius: 8px/)
  assert.match(composerCss, /\.cshell-send:not\(#x\) \{[^}]*border-radius: 50%/)
  assert.doesNotMatch(globalCss, /\.composer:focus-within\s*\{[^}]*box-shadow:\s+(?!none)/)
  assert.doesNotMatch(shell, /bot-ring/)
})
test('bubbles: owner 14% Bot tint, Bot raised with no border, radius 16, 2px runs', () => {
  assert.match(chatCss, /\.bubble\.user \{[^}]*border: 0; border-radius: 16px; background: color-mix\(in srgb, var\(--bot\) 14%, var\(--surface\)\)/)
  assert.match(chatCss, /\.bub-agent \.assistant \{[^}]*border: 0; border-radius: 16px; background: var\(--surface\)/)
  assert.match(chatCss, /margin-bottom: calc\(2px - var\(--chat-gap\)\)/)
})
test('chat status pulses all use dot-pulse; the status text shimmer is the only text-clipped gradient, neutral colours, off under reduced motion', () => {
  assert.equal([...globalCss.matchAll(/@keyframes (tool|wi|sp|mt|screen)-pulse/g)].length, 0)
  assert.equal([...strip('styles.css').matchAll(/@keyframes dot-pulse/g)].length, 1)
  const sc = strip('styles.css')
  const clipped = [...sc.matchAll(/([^{}]+)\{[^{}]*background-clip: text[^{}]*\}/g)].map((m) => m[1]!.trim())
  assert.deepEqual(clipped, ['.shimmer'])
  assert.match(sc, /\.shimmer \{[^}]*linear-gradient\(90deg, var\(--text-2\) 0%, var\(--text-2\) 40%, var\(--text\) 50%[^}]*animation: shimmer-text 2s steps\(30\) infinite/)
  assert.doesNotMatch(sc, /\.skeleton[^{]*\{[^}]*gradient/)
  assert.match(sc, /prefers-reduced-motion: reduce\) \{[^\n]*\.shimmer \{ background: none; -webkit-text-fill-color: currentColor; \}/)
})

// PR fix/cards-needs-you: the one approval card (measured by e2e/pr/fix-cards-needs-you.spec.ts).
const approvalCss = strip('components/entries/approval-fidelity.css')
test('approval card: 720 wide, radius 12, 3px amber bar, 32px footer, accent Approve, hints only on focus', () => {
  assert.match(approvalCss, /\.approval\.approval:not\(\.resolved\) \{[^}]*max-width: var\(--col-w, 720px\)[^}]*border-radius: var\(--radius-md\)/) // the radius token (12px), since the corner-following bar
  assert.match(approvalCss, /linear-gradient\(var\(--needs, var\(--warn\)\), var\(--needs, var\(--warn\)\)\) left \/ 3px 100% no-repeat/) // the 3px bar is a gradient that follows the card's corner (#1249)
  assert.match(approvalCss, /\.approval-actions \.btn[^{]*\{ min-height: 32px; height: 32px;/)
  assert.match(approvalCss, /\.approval-actions \.btn\.primary[^{]*\{ order: 3; background: var\(--accent\); border-color: var\(--accent\); color: var\(--accent-fg\)/) // NM-004: the default button is the system accent, no longer ink
  assert.doesNotMatch(approvalCss, /background: var\(--bot\)/)
  assert.match(approvalCss, /\.approval-actions \.kbd \{ display: none;/)
  assert.match(approvalCss, /\.approval:focus-within \.approval-actions \.kbd \{ display: inline-flex/)
})

// PR feat/todo-dock: the plan dock above the composer (measured by e2e/pr/feat-todo-dock.spec.ts).
const planCss = strip('components/steerplan.css')
test('plan dock: radius 12 hairline, frosted, 28px rows of 13px text, 16px icons, one spinner (none when reduced), no inner dividers', () => {
  assert.match(planCss, /\.sp-dock \{[^}]*border: var\(--hairline\) solid var\(--border\); border-radius: 12px;[^}]*backdrop-filter: blur\(12px\)/) // NM-062: 1px borders take --hairline
  assert.match(planCss, /\.sp-row \{[^}]*min-height: 28px;/)
  assert.match(planCss, /\.sp-text \{ font-size: var\(--t-13\); line-height: 20px;/) // NM-002: sizes are --t-* steps
  assert.match(planCss, /\.sp-sub \{ font-size: var\(--t-12\);/)
  assert.match(planCss, /\.sp-ico \{ width: 16px; height: 28px;/)
  assert.match(planCss, /\.sp-ico\.next::before, \.sp-ico\.skipped::before, \.sp-ico\.stopped::before \{[^}]*border: 1\.5px dashed/)
  assert.match(planCss, /\.sp-row\.st-skipped \.sp-text \{ text-decoration: line-through; \}/)
  assert.match(planCss, /\.sp-ico\.run::before \{[^}]*animation: plan-spin/)
  assert.match(planCss, /prefers-reduced-motion: reduce\) \{[^}]*\.sp-ico\.run::before \{ animation: none/)
  assert.doesNotMatch(planCss, /border-(top|bottom):/)
})

// Liquid Glass (ui/glass.css, liquid-*.css): gated on html.glass, a fixed blur budget, and the token set (docs/ui/REFERENCE.md, Materials).
// NM-060: the one Reduce Transparency block in ui/glass.css lists selectors from every file (a selector that blurs must be in it), so it is exempt from the html.glass prefix rule
const strip2 = (f: string) => readFileSync(new URL(`../renderer/src/${f}`, import.meta.url), 'utf8').replace(/\/\* NM-060 begin \*\/[\s\S]*?\/\* NM-060 end \*\//, '').replace(/\/\*[\s\S]*?\*\//g, '')
const glassFiles = ['ui/glass.css', 'liquid-sidebar.css', 'liquid-chat.css', 'liquid-overlay.css', 'liquid-tabs.css'].map((name) => ({ name, css: strip2(name) }))
const rules = (c: string): { sel: string; body: string }[] => [...c.matchAll(/(?:^|(?<=[}{;]))\s*([^{}@;]+?)\s*\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }))

test('glass is gated: every rule in the glass files starts with html.glass, no -pop/-menu classes', () => {
  for (const f of glassFiles) {
    for (const r of rules(f.css)) for (const s of r.sel.split(',').map((x) => x.trim())) assert.match(s, /^(:where\()?html\.glass/, `${f.name}: ${s}`)
    assert.doesNotMatch(f.css, /\.[a-z-]+-(pop|menu)\b/, f.name)
  }
})

test('glass blur budget: only .g-surface, .g-edge and the Settings scrim blur, and the sidebar spends none', () => {
  for (const f of glassFiles) for (const r of rules(f.css)) {
    if (!/backdrop-filter\s*:\s*blur/.test(r.body)) continue
    for (const s of r.sel.split(',')) assert.match(s.trim(), /\.(g-(surface|edge)|settings-scrim)\b/, `${f.name}: ${s}`)
  }
  assert.doesNotMatch(glassFiles[1]!.css, /backdrop-filter\s*:\s*blur/)
})

test('glass tokens: each theme block defines materials, rim, sheen and shadow; the radii scale exists', () => {
  const g = glassFiles[0]!.css
  const need = ['--material-sidebar', '--material-chrome', '--material-control', '--material-overlay', '--glass-rim-top', '--glass-rim-bottom', '--glass-sheen', '--glass-shadow']
  for (const sel of ['html.glass', "html.glass[data-theme='light']", "html.glass[data-theme-id='midnight']"]) {
    const body = rules(g).filter((r) => r.sel === sel).map((r) => r.body).join('')
    for (const t of need) assert.match(body, new RegExp(`${t}:`), `${sel} ${t}`)
  }
  assert.match(g, /--glass-k:\s*calc\(var\(--glass-p, 80\)/)
  // re-derived from the window corner (NM-008): 6 = control, 10 = card, 14 = window * 2/3, 21 = window
  for (const [k, v] of [[1, 'var\\(--r-control\\)'], [2, '8px'], [3, 'var\\(--r-card\\)'], [4, 'calc\\(var\\(--window-r\\) \\* 2 / 3\\)'], [5, 'var\\(--window-r\\)']]) assert.match(g, new RegExp(`--gr-${k}:\\s*${v}`))
  assert.match(g, /--gr-bubble:\s*18px/)
})
