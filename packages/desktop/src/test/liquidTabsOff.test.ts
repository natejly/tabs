import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// LGT-4 guard: with Liquid Glass off, tabs render as before. The tab rules of the four stylesheets that style them are hashed; the glass skin lives only in liquid-tabs.css.
// If you change a tab rule on purpose, run with PRINT_TAB_HASHES=1 and update the table below.
const url = (f: string) => new URL(`../renderer/src/${f}`, import.meta.url)
const TAB = /\.bs-|\.top-rail|\.stage-open|\.ui-tab|\.xl-tab|\.sheet-tab/
function tabRules(file: string): string {
  const css = readFileSync(url(file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  for (const m of css.matchAll(/(?:^|(?<=[}{;]))\s*([^{}@;]+?)\s*\{([^{}]*)\}/g)) if (TAB.test(m[1]!)) out.push(`${m[1]!.trim().replace(/\s+/g, ' ')}{${m[2]!.trim().replace(/\s+/g, ' ')}}`)
  return out.join('\n')
}
const hash = (s: string) => createHash('sha256').update(s).digest('hex')

const EXPECTED: Record<string, string> = {
  'components/toprail.css': '6c5734c240cc45c7305597e2bd53ec6a00c96be1ac8a871a272d360028666981',
  'components/browserstrip.css': 'f2580ddc174054d78c965356558ae4c599dc32917cb589d9bec9cdb9b380c6c6',
  'ui/primitives.css': 'fb47b4bae03ba11dd3d4a51cb8758e1897cb7f06b4dd815039be3f7b448d050b',
  'styles.css': '4c19fb0627cb1e4dc657812bc3fbee0310d2405473397a745fd007955b62cd37',
}

test('the tab rules of toprail, browserstrip, primitives and styles are unchanged (glass off renders as before)', () => {
  const got = Object.fromEntries(Object.keys(EXPECTED).map((f) => [f, hash(tabRules(f))]))
  if (process.env.PRINT_TAB_HASHES) console.log(JSON.stringify(got, null, 2))
  for (const f of Object.keys(EXPECTED)) {
    assert.ok(tabRules(f).length > 0, `${f} has tab rules`)
    assert.equal(got[f], EXPECTED[f], `${f}: tab rules changed; the glass skin belongs in liquid-tabs.css under html.glass`)
  }
})

test('liquid-tabs.css is the only place the glass skin lives: the four stylesheets never mention html.glass for tabs', () => {
  for (const f of Object.keys(EXPECTED)) for (const line of tabRules(f).split('\n')) assert.doesNotMatch(line, /html\.glass/, f)
})
