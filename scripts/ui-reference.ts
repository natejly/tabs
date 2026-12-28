// Generates docs/ui/REFERENCE.md from ui.tsx (exports + JSDoc) and the CSS custom properties in styles.css.
// `pnpm ui:ref` writes it; packages/desktop/src/test/uiReference.test.ts fails when the file is stale.
// Components need a one-line JSDoc (the purpose); add `@example` for a real usage snippet.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const UI = 'packages/desktop/src/renderer/src/ui.tsx'
const CSS = 'packages/desktop/src/renderer/src/styles.css'
const PRIM = 'packages/desktop/src/renderer/src/ui'
export const OUT = join(root, 'docs/ui/REFERENCE.md')

const matchClose = (s: string, open: number): number => {
  const pairs: Record<string, string> = { '{': '}', '(': ')', '[': ']' }
  let d = 0
  for (let i = open; i < s.length; i++) {
    if (pairs[s[i]]) d++
    else if (Object.values(pairs).includes(s[i]) && !(s[i] === '>' )) if (--d === 0) return i
  }
  throw new Error('unbalanced')
}

/** Split on top-level `;` `,` and newlines, ignoring brackets, generics, arrows and /** comments (kept attached to the next item). */
const splitTop = (s: string, seps: string): string[] => {
  const out: string[] = []
  let d = 0, cur = '', i = 0
  while (i < s.length) {
    if (s.startsWith('/*', i)) { const e = s.indexOf('*/', i) + 2; cur += s.slice(i, e); i = e; continue }
    const c = s[i]
    if ('{(['.includes(c) || (c === '<' && /[\w>]/.test(s[i - 1] ?? ''))) d++
    else if ('})]'.includes(c) || (c === '>' && s[i - 1] !== '=' && d > 0)) d--
    if (d === 0 && seps.includes(c)) { out.push(cur); cur = '' } else cur += c
    i++
  }
  out.push(cur)
  return out.map((x) => x.trim()).filter(Boolean)
}

const docText = (c: string) => c.trim().replace(/^\/\*\*|\*\/$/g, '').split('\n').map((l) => l.replace(/^\s*\*? ?/, '')).join('\n').trim()
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ')

type Prop = { name: string; type: string; optional: boolean; doc: string }
type Entry = { name: string; kind: 'component' | 'function' | 'type'; purpose: string; example?: string; props: Prop[]; params?: string; source?: string }

function parseProps(typeBody: string): Prop[] {
  const props: Prop[] = []
  for (const item of splitTop(typeBody, ';\n')) {
    const m = item.match(/^((?:\/\*\*[\s\S]*?\*\/\s*)*)([\w]+)(\?)?\s*:\s*([\s\S]+)$/)
    if (m) props.push({ name: m[2], optional: !!m[3], type: m[4].trim().replace(/,$/, ''), doc: docText(m[1] || '') })
  }
  return props
}


/** Props of a forwardRef component: every `{ ... }` block in its props type, following named `type X = ...` aliases in the same file. */
function propsFromType(typeText: string, src: string): Prop[] {
  const seen = new Set<string>(), texts = [typeText]
  for (let i = 0; i < texts.length; i++) for (const id of texts[i]!.match(/\b[A-Z]\w*/g) ?? []) {
    if (seen.has(id)) continue
    seen.add(id)
    const m = src.match(new RegExp(`(?:^|\\n)(?:/\\*\\*[\\s\\S]*?\\*/\\s*)?(?:export )?type ${id}\\s*=([\\s\\S]*?)(?=\\n(?:/\\*\\*|export |type |const |function )|$)`))
    if (m) texts.push(m[1]!)
  }
  const out = new Map<string, Prop>()
  for (const t of texts) for (let i = 0; i < t.length; i++) if (t[i] === '{') {
    const e = matchClose(t, i)
    for (const p of parseProps(t.slice(i + 1, e))) if (!out.has(p.name)) out.set(p.name, p)
    i = e
  }
  return [...out.values()]
}

export function parseUi(src: string, only?: Set<string>): Entry[] {
  const entries: Entry[] = []
  const re = /(\/\*\*(?:(?!\/\*\*)[\s\S])*?\*\/\s*)?^export (async )?(function|const|type) (\w+)/gm
  for (const m of src.matchAll(re)) {
    const [, jsdoc, , kw, name] = m
    if (only && !only.has(name!)) continue
    const start = m.index! + m[0].length
    const end = src.indexOf('\nexport ', start)
    const body = src.slice(start, end < 0 ? undefined : end)
    const doc = jsdoc ? docText(jsdoc.trim()) : ''
    const ex = doc.match(/@example\n?([\s\S]*)$/)
    const purpose = doc.replace(/@example[\s\S]*$/, '').trim().replace(/\s+/g, ' ')
    if (!purpose) throw new Error(`ui.tsx: export ${name} has no JSDoc purpose line; add one`)
    if (kw === 'type') {
      entries.push({ name, kind: 'type', purpose, props: [], source: `type ${name}${body}`.split('\n\n')[0].trim() })
      continue
    }
    const fr = body.match(/^\s*=\s*forwardRef<[^,]+,\s*([\s\S]*?)>\(function/)
    if (fr) {
      const props = propsFromType(fr[1]!, src)
      if (!ex) throw new Error(`ui: export ${name} has no @example; add one`)
      entries.push({ name, kind: 'component', purpose, props, example: ex[1].trim() })
      continue
    }
    const open = body.indexOf('(')
    const aliasOnly = open < 0 || body.slice(0, open).includes('\n')
    if (aliasOnly) { entries.push({ name, kind: 'function', purpose, props: [], params: `alias of ${body.replace(/^\s*=\s*/, '').trim().split('\n')[0]}`, example: ex?.[1].trim() }); continue }
    const paramsStr = body.slice(open + 1, matchClose(body, open))
    let props: Prop[] = []
    let params: string | undefined
    if (paramsStr.trimStart().startsWith('{')) {
      const a = paramsStr.indexOf('{')
      const aEnd = matchClose(paramsStr, a)
      const b = paramsStr.indexOf('{', aEnd)
      if (b > 0) props = parseProps(paramsStr.slice(b + 1, matchClose(paramsStr, b)))
      else { const named = paramsStr.slice(aEnd + 1).match(/^\s*:\s*([A-Z]\w*)/); if (named) props = propsFromType(named[1]!, src) }
    } else params = splitTop(paramsStr, ',').join(', ')
    const component = /^[A-Z]/.test(name)
    entries.push({ name, kind: component ? 'component' : 'function', purpose, props, params, example: ex?.[1].trim() })
  }
  return entries
}

const snippet = (e: Entry) => {
  if (e.example) return e.example
  const req = e.props.filter((p) => !p.optional).map((p) => `${p.name}={…}`).join(' ')
  return e.kind === 'component' ? `<${e.name}${req ? ' ' + req : ''} />` : `${e.name}(${e.params ?? ''})`
}

function parseVars(css: string, selector: RegExp): Map<string, string> {
  const m = selector.exec(css)
  if (!m) throw new Error(`styles.css: block ${selector} not found`)
  const body = css.slice(m.index + m[0].length, matchClose(css, m.index + m[0].length - 1)).replace(/\/\*[\s\S]*?\*\//g, '')
  const vars = new Map<string, string>()
  for (const d of body.split(';')) { const v = d.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/); if (v) vars.set(v[1], v[2].replace(/\s+/g, ' ')) }
  return vars
}

const px = (v: string | undefined) => (v && /^-?[\d.]+px$/.test(v) ? parseFloat(v) : NaN)

function tokens(css: string): string {
  const dark = parseVars(css, /^:root, \[data-theme='dark'\] \{/m)
  const light = parseVars(css, /^(?::root:not\(\[data-theme='light'\]\) :is\([^\n]*)?\[data-theme='light'\] \{/m) // plain [data-theme='light'] since markdown stopped borrowing it
  const names = (re: RegExp) => [...dark.keys()].filter((k) => re.test(k))
  const row = (k: string) => `| \`${k}\` | \`${esc(dark.get(k)!)}\` |`
  const table = (re: RegExp) => ['| Token | Value |', '|---|---|', ...names(re).map(row)].join('\n')
  const surf = ['--glass-rail-bg', '--bg', '--surface', '--surface-2', '--surface-hover', '--border', '--border-strong', '--control-border', '--text', '--text-2', '--text-3', '--accent', '--accent-fg', '--ok', '--warn', '--bad', '--info', '--backdrop']
  const surfaces = ['| Token | Dark | Light |', '|---|---|---|', ...surf.map((k) => `| \`${k}\` | \`${esc(dark.get(k) ?? '')}\` | \`${esc(light.get(k) ?? 'same')}\` |`)].join('\n')
  const focus = names(/^--focus/)
  const radii = names(/^--radius-/).filter((k) => !['--radius-full'].includes(k))
  const offRadius = radii.filter((k) => ![4, 8, 12, 16].includes(px(dark.get(k)))).map((k) => `\`${k}\` (${dark.get(k)})`)
  const offSpace = names(/^--s-\d/).filter((k) => ![2, 4, 8, 12, 16, 24, 32, 48].includes(px(dark.get(k)))).map((k) => `\`${k}\` (${dark.get(k)})`)
  const fracFs = names(/^--fs-/).filter((k) => !Number.isInteger(px(dark.get(k)))).map((k) => `\`${k}\``)
  return `## Design tokens

Read from the CSS custom properties in \`styles.css\` (the \`:root\` dark block, light overrides where they differ). Use these, never literals. The target scale is the design review's (radius 4/8/12/16/full, spacing 2/4/8/12/16/24/32/48, type 11/12/13/15/17/22/28).

### Radius
${table(/^--(radius|r-)/)}

Target use: 8 controls (\`--radius-sm\`), 12 cards (\`--radius-md\`), 16 panels, modals, menus, popovers, bubbles, composer (\`--radius-lg\`), full only for chips, toggles, avatars and status dots. Inner radius = outer radius minus the inset; insets are 4, 8 or 12.

### Control sizes (HIG 5.2)
${table(/^--(ctl-|field-h|search-h|row-h|hairline|frame-(pad|head-h)$)/)}

Sizes come from these tokens (mini 16, small 20, medium 24, large 28, extra large 36). Dense chrome uses small; the browser toolbar keeps Chrome's 32. Cards in the chat (the live page card, the UI card) take their inset from \`--frame-pad\`, and a header row its height from \`--frame-head-h\`. The \`size\` prop on the controls follows in NM-029 to NM-033.

### Spacing
${table(/^--s-\d/)}

Use 2 (micro), 4, 8, 12, 16, 24, 32, 48. Off-scale steps still defined: ${offSpace.join(', ') || 'none'}; do not use them in new code.

### Type
${table(/^--(t-|fs-|lh-|font|mono)/)}

Use the whole-pixel \`--t-*\` scale (caption 11/16, meta 12/16, UI 13/20, reading 15/22, h3 17/24, h2 22/28, h1 28/36). \`--fs-*\` are the old fractional steps (${fracFs.join(', ')}) kept for unmigrated surfaces. Weights 400, 500, 600.

### Surfaces, text, status
${surfaces}

L0 to L2 are flat with a border; only L3 (menus, dialogs) has a shadow (\`--overlay-shadow\`). Hover, pressed and selected are alpha overlays (strengths and rules: docs/motion.md). Never dim text with opacity; use \`--text-2\` or \`--text-3\`.

### Focus
${focus.length ? table(/^--focus/) : 'No `--focus-*` token exists yet. The ring colour is `--info`. Draw it as `outline: 2px solid var(--info); outline-offset: 2px` (`-1px` on inputs) on `:focus-visible`.'}

### Overlays and motion
${table(/^--(overlay|backdrop|dur-1|ease$)/)}

Motion tokens live in \`motion.css\` (it loads after \`styles.css\`, so the values above are fallbacks). One UI curve, \`--ease-out\` (\`cubic-bezier(0.23, 1, 0.32, 1)\`); \`--spring-snappy\` for layout and disclosure; \`--spring-bouncy\` (4.6% overshoot) only for the Bot character and rare first-time moments. Durations: \`--dur-hover\` 100, \`--dur-snap\`/\`--dur-pop\` 160, \`--dur-reveal\` 240, \`--dur-spring\` 280. UI motion stays under 300ms. Keyboard-driven changes (\`html[data-input=key]\`, \`keyDriven()\` in \`lib/motion.ts\`) never animate. Reduced motion keeps fades and spinners, drops movement. See \`docs/motion.md\`.

### Off-scale radius tokens
${offRadius.join(', ') || 'none'}. These exist for legacy surfaces; do not reach for them in new code.
`
}

const rules = `## Rules

- Native Mac look (NM-A1, REFERENCE-HIG): the font is the system font (\`--font\` is \`system-ui\`, mono is Menlo), surfaces are neutral, text uses the alpha label colours (\`--label\` to \`--label-4\`), controls and links use the macOS accent. No bundled fonts, no beige, no blue-tinted greys.
- Controls (buttons, inputs, selects, segmented) are 24 pt tall (\`--ctl-h-medium\`; 20 small in dense chrome, 16 mini) with radius 6 (\`--r-control\`); large (28) and extra large (36) controls are capsules. (Liquid Glass on: capsules and round buttons are full radius, from \`--gr-*\`.)
- Cards 10 (\`--r-card\`). Dialogs, menus, popovers, bubbles and the composer 16. The main panel runs to the window's right and bottom edge, where the window rounds it; only its corners beside the sidebar are round (\`--radius-panel\`, \`--window-r\` minus the 8 px gap). Full radius only for chips, toggles, avatars, status dots.
- Focus is one global ring in \`styles.css\`: a 3px outline in \`--focus-ring-color\` (90 percent of the accent), offset 0 (-3px on rows), for keyboard focus on buttons and rows and any focus on text fields; hidden when the window is inactive. No \`box-shadow\` rings, no Bot-colour glow, no \`--info\` ring, no \`outline: none\` without a \`:focus-visible\` replacement.
- No gradients, glows or glass highlights on controls inside the panel while Liquid Glass is off. With it on, the glass primitives (\`.g-*\`, \`R/ui/glass.css\`) are the only place a rim, sheen or backdrop blur may be declared. Cards and panels are flat with a hairline border; shadows only on floating surfaces (menus, popovers, dialogs, toasts, floating bars) and buttons darken on press (only icon-only buttons and Send also shrink a little; see docs/motion.md).
- Menus and popovers: radius 16, padding 8, items radius 8 and 24px tall (the HIG menu row), full-bleed separators, one shadow. Use \`ContextMenu\`. (Liquid Glass on: menus 14, items 8, dialogs and palette 20.)
- Dialogs: radius 16, padding 24, widths 400, 520 or 720, 24px buttons with radius 6, destructive action is a filled red button. Use \`Modal\` or \`askConfirm\`.
- Labels and buttons are sentence case. No uppercase tracked eyebrows, no negative letter-spacing on small text.
- Font weight 600 only on titles. Body and controls are 400 or 500. Never 700 or above in UI text.
- Spacing and sizes come from the tokens above. No fractional pixel font sizes, no hex literals outside token definitions.
- Known option sets (models, providers, Bots, crews, timezones) use \`Combobox\` or a select, never free text.
- Icon-only buttons get \`aria-label\` and a \`Tip\`. Never the native \`title\` attribute.
- A unit test (\`uiRatchet.test.ts\`) fails on a new raw \`<button>\`, a new hand-rolled \`mousedown\`/\`pointerdown\` outside-press listener, or a new CSS class ending in \`-pop\` or \`-menu\` outside \`ui/\`. Use \`Button\`, \`Menu\`, \`Popover\` or \`Dialog\`; when you migrate a file, lower its baseline with \`UPDATE_UI_RATCHET=1\`.
`

const GLASS = 'packages/desktop/src/renderer/src/ui/glass.css'
/** `--name: value` rows from the glass theme blocks, one column per theme (dark = html.glass, then light, then midnight). */
const glassTable = (css: string, re: RegExp): string => {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const block = (sel: string) => Object.fromEntries([...text.matchAll(new RegExp('(?<=^|\\})\\s*' + sel.replace(/[[\]().']/g, '\\$&') + ' \\{([^}]*)\\}', 'g'))].flatMap((b) => [...b[1]!.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()])))
  const [d, l, m] = [block('html.glass'), block("html.glass[data-theme='light']"), block("html.glass[data-theme-id='midnight']")]
  return ['| Token | Dark | Light | Midnight |', '|---|---|---|---|', ...Object.keys(l).filter((k) => re.test(k)).map((k) => `| \`${k}\` | \`${esc(d[k] ?? '')}\` | \`${esc(l[k] ?? '')}\` | \`${esc(m[k] ?? '')}\` |`)].join('\n')
}

const materials = (css: string) => `## Materials (Liquid Glass)

Liquid Glass is an Appearance setting (\`liquidGlass\`, on by default) with a Glass opacity slider (\`glassOpacity\`, 40 to 100, default 80, shown only while the switch is on). It is one class on \`<html>\` (\`html.glass\`) plus \`--glass-p\`. Every glass rule lives in \`ui/glass.css\` or a \`liquid-*.css\` file and every selector starts with \`html.glass\`, so with the switch off nothing changes. Glass is the navigation and control layer. The cards in a chat (a permission, a question, a plan, a widget) take its edge and sheen over an opaque fill, with no blur. Other content (messages, code, documents, web pages, settings rows and cards) stays solid.

Fills are alphas at opacity 80 and scale with \`--glass-k\` (\`--glass-p\` / 80). The sidebar tint sits over the window's backdrop: native vibrancy on macOS, acrylic on Windows 11 22H2 and later, a plain see-through window on Linux (\`backdropFor\` in \`main/frame.ts\`).

${glassTable(css, /^--material-(sidebar|chrome|control|control-hover|overlay)$/)}

Blur and saturate: chrome 20px / 1.6 (1.4 midnight), overlay 28px / 1.8 (1.5 midnight). Sidebar and controls spend none.

### Rim, sheen, shadow

${glassTable(css, /^--glass-(rim-top|rim-bottom|keyline|shadow|shadow-pop|sep)$/)}

The rim is a 1px gradient ring cut out with a mask on \`::after\` (bright along the top, a fainter lower edge, nothing on the sides). The sheen is the first background layer. Only the \`.g-*\` primitives declare them.

### Radii and sizes

| Token | px | Where |
|---|---|---|
| \`--gr-1\` | 6 | kbd chips, checkboxes |
| \`--gr-2\` | 8 | menu and palette items, toolbar tiles |
| \`--gr-3\` | 10 | window radius, selected sidebar row |
| \`--gr-4\` | 14 | menus, popovers, toasts, floating panels |
| \`--gr-5\` | 20 | dialogs, palette, quick entry |
| \`--gr-bubble\` | 18 | owner bubble |
| \`--gr-full\` | 999 | capsules, round buttons, avatars |

Sizes: \`--g-h-field\` 36, \`--g-h-bar\` 35, \`--g-round-lg\` 35, \`--g-round\` 30, \`--g-round-bar\` 32, \`--g-inset\` 8, \`--g-dock-inset\` 10.

### Primitives (\`ui/glass.css\`)

| Class | Use | Radius | Height |
|---|---|---|---|
| \`.g-capsule\` | search, composer field, omnibox | full | 36 |
| \`.g-round\` (\`.lg\`, \`.bar\`, \`.accent\`) | icon buttons | full | 30 (35, 32) |
| \`.g-bar\` | floating header or toolbar | full | 35 |
| \`.g-panel\` | floating tile | 14 | auto |
| \`.g-card\` (\`.waits\`) | a card in a chat or a coding session; \`.waits\` tints one that needs an answer | 18 | auto |
| \`.g-surface\` (\`.xl\`, \`.toast\`) | menus, popovers, palette, dialogs, toasts | 14 (20) | auto |
| \`.g-edge\` (\`.top\`, \`.bottom\`) | blurred scroll-edge strip over a transcript | none | auto |
| \`.g-rim\`, \`.g-sheen\` | rim or sheen on a custom shape | inherit | n/a |

\`::after\` is the rim on every \`.g-*\` element; do not use it for anything else there.

### Blur budget

At most 3 CSS blur layers on screen (native vibrancy does not count), none animating at idle, none over a webview.

| Layer | When |
|---|---|
| \`.g-edge.top\` in the open chat | a chat is open |
| \`.g-edge.bottom\` in the open chat | a chat is open |
| one \`.g-surface\` | a menu, popover, palette or dialog is open |

Flat, no blur: sidebar, sidebar search, rows, round buttons, header capsule, composer capsule, omnibox, web toolbar, toasts (92% fill), cards (opaque fill), quick entry (native vibrancy window), the plan dock. \`design-tokens.test.ts\` fails on a fourth blur surface.

### Chat (Liquid Glass on)

The chat header is a \`.g-bar\` floating 3px from the top; the composer floats as \`[.g-round +] [.g-capsule field] [.g-round trailing]\` 10px from the left, right and bottom (model, effort and context become pills above it while it is focused or has text). The transcript scrolls under both, with a \`.g-edge\` strip at each end. Owner messages are \`--glass-accent\` bubbles (radius \`--gr-bubble\`, \`--glass-on-accent\` text); Bot replies stay unbubbled on the solid panel. Styles live in \`liquid-chat.css\`; \`ComposerShell\` renders the extra \`cshell-lead\`, \`cshell-field\`, \`cshell-trail\` and \`cshell-meta\` wrappers only while the option is on.

### Fallbacks

- Reduce Transparency (live, main re-syncs the backdrop): solid fills, no blur, no sheen, rim kept; the slider is ignored.
- Increase Contrast: opaque fills, the rim becomes a solid 1px \`--control-border\`, 3px focus ring.
- Unfocused window (\`html.blurred\`): no blur composited.
- Linux: no blur behind the window, so \`html.backdrop-clear\` tints the frame much more heavily; the page draws the window buttons and corners.
- Older Windows, or \`TABS_OPAQUE_WINDOW=1\` on Windows and Linux: no backdrop, fills about 10 points more opaque, sidebar solid.
- Accent: the macOS accent colour, darkened until white text passes 4.5:1 (\`glassAccent\`); Tabs blue for graphite and multicolour. A picked Tabs accent swatch wins.
`

const dos = `## Do and don't

From the 2026-11-17 UX and unslop audits (\`design-review-1115/audit-1117.md\`, \`unslop-1117.md\`).

| Don't | Do |
|---|---|
| Add a new \`.foo-pop\` or \`.foo-menu\` popover with its own outside-click and Escape handlers (17 exist today) | \`ContextMenu\` |
| Write a bespoke overlay and scrim (\`ql-scrim\`, \`cs-scrim\`, \`rail-pop-backdrop\`) | \`Modal\`, or \`askConfirm\` for yes/no |
| Add another segmented or tab CSS variant (\`.stage-seg\`, \`.cg-seg\`, \`.sheet-tabs\`) | \`Segmented\` |
| Use \`title="..."\` for a tooltip (55 buttons) | \`<Tip label="..."><button aria-label="...">\` |
| Use \`window.confirm\` or \`alert\` | \`askConfirm({ title, danger })\` |
| Write a raw \`<input>\` or \`<select>\` with a hand-made label | \`Field\`, with \`Combobox\` for fixed lists |
| Put a Bot-colour \`box-shadow\` on \`:focus\` (composer, rail tile) | The shared 2px outline on \`:focus-visible\` |
| Use pill radius (\`999px\`) on a button or input | Radius 8 (\`--radius-sm\`) |
| Set uppercase, letter-spaced section labels (16 classes) | Sentence-case label at 12/500 in \`--text-2\` |
| Declare \`font-weight: 600\` on body or control text (130 declarations) | 400 or 500; 600 on titles |
| Use \`13.125px\`, \`13.5px\`, \`11.5px\` font sizes | \`--t-13\`, \`--t-12\`, \`--t-11\` |
| Add a rim, sheen or backdrop blur by hand | \`.g-capsule\`, \`.g-round\`, \`.g-bar\`, \`.g-surface\`, \`.g-edge\` (Liquid Glass), else a flat surface token and a 1px \`--border\` |
| Dim text with \`opacity\` | \`--text-2\` or \`--text-3\` |
| Add a new \`*pulse*\` keyframe or a glowing status dot | The existing status dot, no halo |
| Hard-code colours or radii in \`style={{ }}\` | A CSS class using the tokens |
| Show a raw error string or an empty box while loading | \`Banner kind="error"\`, \`Skeleton\`, \`EmptyState\` |
`

export function generate(): string {
  const entries = parseUi(readFileSync(join(root, UI), 'utf8'))
  const css = readFileSync(join(root, CSS), 'utf8')
  const barrel = readFileSync(join(root, PRIM, 'index.ts'), 'utf8')
  const exported = new Set([...barrel.matchAll(/export \{([^}]*)\}/g)].flatMap((m) => m[1]!.split(',').map((x) => x.trim()).filter((x) => x && !x.startsWith('type '))))
  const prim = readdirSync(join(root, PRIM)).filter((f) => /\.tsx?$/.test(f) && f !== 'index.ts').sort().flatMap((f) => parseUi(readFileSync(join(root, PRIM, f), 'utf8'), exported))
  const render = (e: Entry) => {
    const head = `### \`${e.name}\`${e.kind === 'type' ? ' (type)' : ''}\n\n${e.purpose}\n`
    if (e.kind === 'type') return `${head}\n\`\`\`ts\n${e.source}\n\`\`\`\n`
    const sig = !e.params ? '' : e.params.startsWith('alias of ') ? `\nAlias of \`${e.params.slice(9)}\`.\n` : `\nSignature: \`${e.name}(${e.params})\`\n`
    const table = e.props.length
      ? `\n| Prop | Type | Notes |\n|---|---|---|\n${e.props.map((p) => `| \`${p.name}${p.optional ? '?' : ''}\` | \`${esc(p.type)}\` | ${esc(p.doc)} |`).join('\n')}\n`
      : ''
    return `${head}${sig}${table}\n\`\`\`tsx\n${snippet(e)}\n\`\`\`\n`
  }
  const comps = entries.map(render)
  for (const e of prim) if (!e.example) throw new Error(`ui/: export ${e.name} has no @example; add one`)
  const primitives = prim.map(render)
  return `# Tabs UI reference

Generated by \`pnpm ui:ref\` from \`${UI}\` and \`${CSS}\`. Do not edit by hand: change the source (a JSDoc line, an \`@example\`, a token) and regenerate. A unit test fails when this file is stale.

Before any UI change, read this. Reach for a component below before writing CSS. If the control you need is missing, extend \`ui.tsx\` rather than adding a one-off class.

${rules}
${tokens(css)}
${materials(readFileSync(join(root, GLASS), 'utf8'))}
${dos}
## Components (\`${UI}\`)

${comps.join('\n')}
## Primitives (\`${PRIM}/\`, notices: THIRD_PARTY_NOTICES.md)

The design-review primitives. Prefer these for new UI; the legacy components above are migrating onto them. Import from \`ui/index\`.

${primitives.join('\n')}`.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(OUT, generate())
  console.log(`wrote ${OUT}`)
}
