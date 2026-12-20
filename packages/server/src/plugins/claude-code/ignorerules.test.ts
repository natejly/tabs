import test from 'node:test'
import assert from 'node:assert/strict'
import { ignoredBy, parseIgnore } from './ignorerules.js'
import { fuzzyMatch, rankMatches } from './filesearch.js'

test('.ignore: globs, folders, anchoring, re-include, nested base', () => {
  const r = parseIgnore('# c\n*.log\nbuild/\n/top.txt\ndocs/**/*.tmp\n!keep.log\n')
  assert.equal(ignoredBy(r, 'a/b.log'), true)
  assert.equal(ignoredBy(r, 'keep.log'), false)
  assert.equal(ignoredBy(r, 'x/build/o.js'), true)
  assert.equal(ignoredBy(r, 'build'), undefined) // a folder rule needs something inside
  assert.equal(ignoredBy(r, 'top.txt'), true)
  assert.equal(ignoredBy(r, 'a/top.txt'), undefined)
  assert.equal(ignoredBy(r, 'docs/a/b/x.tmp'), true)
  assert.equal(ignoredBy(r, 'src/a.ts'), undefined)
  const n = parseIgnore('gen/\n', 'pkg/')
  assert.equal(ignoredBy(n, 'pkg/gen/a.ts'), true)
  assert.equal(ignoredBy(n, 'other/gen/a.ts'), undefined)
})

test('go to file: substring first, then fuzzy letters, accents and case ignored, ranges mark the match', () => {
  assert.deepEqual(fuzzyMatch('src/Café.ts', 'cafe')?.ranges, [[4, 8]])
  assert.equal(fuzzyMatch('src/Café.ts', 'cafe')?.tier, 0)
  assert.equal(fuzzyMatch('src/components/Button.tsx', 'button')?.tier, 0)
  assert.equal(fuzzyMatch('src/button/index.ts', 'button')?.tier, 1)
  assert.equal(fuzzyMatch('src/app.ts', 'sat')?.tier, 2)
  assert.equal(fuzzyMatch('src/app.ts', 'zzz'), null)
  assert.deepEqual(rankMatches(['a/xbutton.ts', 'button.ts', 'b/u_t_t.ts'], 'but').map((m) => m.path), ['button.ts', 'a/xbutton.ts', 'b/u_t_t.ts'])
  assert.deepEqual(rankMatches(['src/app.ts', 'readme.md'], 'sat').map((m) => m.path), ['src/app.ts'])
})
