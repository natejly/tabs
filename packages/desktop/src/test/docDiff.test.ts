import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contrast, THEMES } from '@boathouse/protocol'
import { agentSteps, capHunks, mark, revLabel, stepFrom } from '../renderer/src/lib/docDiff'

const rows = [{ version: 5, author: 'agent', by: 'Ada' }, { version: 4, author: 'owner' }, { version: 3, author: 'agent' }, { version: 1, author: 'agent' }]

test('steps walk agent changes only, older and newer, clamped at the ends', () => {
  const s = agentSteps(rows)
  assert.deepEqual(s, [5, 3, 1])
  assert.equal(stepFrom(s, null, -1), 5)
  assert.equal(stepFrom(s, 5, -1), 3)
  assert.equal(stepFrom(s, 1, -1), 1)
  assert.equal(stepFrom(s, 3, 1), 5)
  assert.equal(stepFrom(s, 5, 1), 5)
  assert.equal(stepFrom([], 3, 1), null)
})

test('marks carry add/remove beyond colour; caps count what is hidden; labels name the agent', () => {
  assert.deepEqual(['+', '-', ' ', '...'].map((t) => mark(t as '+')), ['+', '-', '', '⋯'])
  const h = Array.from({ length: 20 }, () => ({ t: '+' as const, text: 'x' }))
  assert.deepEqual([capHunks(h, 12).shown.length, capHunks(h, 12).hidden, capHunks(h, 30).hidden], [12, 8, 0])
  assert.deepEqual(rows.map(revLabel), ['Ada', 'You', 'The Bot', 'The Bot'])
})

// Diff rows are --ok / --bad text on the -soft tint (14% dark, 10% light) over bg (.docdiff paints its own --bg) and surface.
const over = (fg: string, bg: string, a: number): string => '#' + [1, 3, 5].map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, '0')).join('')
test('diff row text reaches 4.5:1 on its own tint in every theme', () => {
  const fails: string[] = []
  for (const { id, base, t } of THEMES) for (const k of ['ok', 'bad'] as const) for (const b of ['bg', 'surface'] as const) {
    const r = contrast(t[k], over(t[k], t[b], base === 'dark' ? 0.14 : 0.1)); if (r < 4.5) fails.push(`${id} ${k}/${b} ${r.toFixed(2)}`)
  }
  assert.deepEqual(fails, [])
})
