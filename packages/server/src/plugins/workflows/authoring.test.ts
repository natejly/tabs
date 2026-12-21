import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { parseFrontmatter, validateSkillMd } from '../../skills.js'
import { CASES } from './authoring/cases.js'
import { grade } from './authoring/grade.js'
import { authoringSkillText } from './skill.js'

const fx = (name: string): string => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'authoring', 'fixtures', name), 'utf8')

test('the shipped authoring skill is a valid skill', () => {
  const md = authoringSkillText()
  const p = validateSkillMd(md, 'tabs-workflows')
  assert.equal(p.name, 'tabs-workflows')
  assert.ok(parseFrontmatter(md).body.includes('w.step'))
})

test('the authoring eval grades files by loading them into the real engine: reference answers pass, a replay-unsafe one fails', async () => {
  for (const c of CASES) assert.deepEqual(await grade(fx(`${c.id}.ts.txt`), c), [], c.id)
  const stamp = CASES.find((c) => c.id === 'keeps-what-it-read')!
  const bad = await grade(fx('keeps-what-it-read.wrong.ts.txt'), stamp)
  assert.equal(bad.length, 1)
  assert.match(bad[0]!, /outside a step/)
  assert.match((await grade('export default { name: "x", run(w { }', stamp))[0]!, /does not load/)
})
