// Finding 4: the ghost colour is a token that keeps 4.5:1 on every theme surface, and never an opacity.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8')
const ghost = readFileSync(new URL('../renderer/src/plugins/inline-complete/ghost.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The declarations of the first block whose selector list contains `sel` and whose body declares --bg. */
function tokens(sel: string): Record<string, string> {
  const re = new RegExp(`${sel.replace(/[[\]()'.]/g, '\\$&')}[^{]*\\{([^}]*)\\}`, 'g')
  for (const m of css.matchAll(re)) {
    if (!/--bg:/.test(m[1]!)) continue
    return Object.fromEntries([...m[1]!.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((x) => [x[1]!, x[2]!]))
  }
  throw new Error(`no block for ${sel}`)
}
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
}
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05) }

for (const [name, sel] of [['dark', ":root, [data-theme='dark']"], ['light', "[data-theme='light']"]] as const) {
  test(`${name}: --text-3 and --text-2 keep 4.5:1 on --bg and --surface`, () => {
    const t = tokens(sel)
    for (const fg of ['--text-3', '--text-2']) for (const bg of ['--bg', '--surface']) {
      assert.ok(t[fg] && t[bg], `${fg} on ${bg} defined`)
      assert.ok(ratio(t[fg]!, t[bg]!) >= 4.5, `${name} ${fg} on ${bg} = ${ratio(t[fg]!, t[bg]!).toFixed(2)}`)
    }
  })
}

test('the ghost uses --text-3 (--text-2 under more contrast) and never an opacity or an animation', () => {
  assert.match(ghost, /\.ig-ghost\s*\{[^}]*color:\s*var\(--text-3\)/)
  assert.match(ghost, /prefers-contrast:\s*more[^{]*\{\s*\.ig-ghost\s*\{\s*color:\s*var\(--text-2\)/)
  assert.doesNotMatch(ghost, /opacity|animation|transition/)
  assert.doesNotMatch(ghost, /--label-2/)
})
