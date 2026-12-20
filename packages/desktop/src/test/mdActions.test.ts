import test from 'node:test'
import assert from 'node:assert/strict'
import { gridCsv, gridHtml, gridMarkdown, gridText, parseAlert } from '../renderer/src/lib/mdActions'

const g = [['a', 'b|c'], ['1,2', '<x>']]
test('formats a table', () => {
  assert.equal(gridCsv(g), 'a,b|c\n"1,2",<x>')
  assert.equal(gridMarkdown(g), '| a | b\\|c |\n| --- | --- |\n| 1,2 | <x> |')
  assert.match(gridHtml(g), /<td>&lt;x&gt;<\/td>/)
  assert.equal(gridText(g).split('\n')[0], 'a    b|c')
})
test('parses alerts', () => {
  assert.deepEqual(parseAlert('[!WARNING]\nCareful'), { kind: 'warning', rest: 'Careful' })
  assert.equal(parseAlert('plain'), null)
})

import { headingSlug, insightToAlert, parseCitation, parseThreadLink, splitTemplates, templatePrompt } from '../renderer/src/lib/mdActions'
import { clampZoom, zoomAt } from '../renderer/src/lib/zoomMath'
import { speakable } from '../renderer/src/lib/readAloud'

test('insight fences become an alert; other text is untouched', () => {
  const out = insightToAlert('a\n`★ Insight ─────────────────────`\nUse X.\nBecause Y.\n`─────────────────────`\nb')
  assert.equal(out, 'a\n> [!INSIGHT]\n> Use X.\n> Because Y.\nb')
  assert.equal(parseAlert('[!INSIGHT]\nx')?.kind, 'insight')
  assert.equal(insightToAlert('plain'), 'plain')
})
test('heading slugs and thread, citation links', () => {
  assert.equal(headingSlug('Hello, World! 2'), 'hello-world-2')
  assert.deepEqual(parseThreadLink('boathouse://thread/bot1/s%202'), { agentId: 'bot1', sessionId: 's 2' })
  assert.equal(parseThreadLink('https://x/thread/a/b'), null)
  assert.deepEqual(parseCitation('t3-citation://v1/e/t/m?text=hi&comment=ok'), { text: 'hi', comment: 'ok' })
  assert.equal(parseCitation('t3-citation://v1/e/t/m?x=1'), null)
})
test('artifact template lines split out, not inside fences', () => {
  const t = '::artifact-template{artifact_kind="email" display_name="Weekly" skill_directory="/s/x" skill_name="artifact-template-weekly"}'
  const parts = splitTemplates(`before\n${t}\nafter\n\`\`\`\n${t}\n\`\`\``)
  assert.equal(parts.length, 3)
  assert.deepEqual(parts[1], { kind: 'email', name: 'Weekly', skill: 'artifact-template-weekly' })
  assert.match(templatePrompt(parts[1] as never), /^Draft an email using the \$artifact-template-weekly template/)
  assert.equal(splitTemplates(t.replace('/s/x', 'rel')).length, 1) // a relative skill directory is not a template
})
test('zoom keeps the point under the cursor and clamps', () => {
  assert.equal(clampZoom(20), 8)
  assert.deepEqual(zoomAt({ s: 1, x: 0, y: 0 }, 2, 100, 0), { s: 2, x: -100, y: 0 })
  assert.deepEqual(zoomAt({ s: 3, x: 5, y: 5 }, 1, 0, 0), { s: 1, x: 0, y: 0 })
})
test('read aloud skips code and markup', () => {
  assert.equal(speakable('# Title\n```js\nx()\n```\nSee [docs](http://a) and `y`.'), 'Title code block. See docs and y.')
})
