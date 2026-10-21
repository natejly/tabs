import assert from 'node:assert/strict'
import test from 'node:test'
import { xmlSafeSvg } from '../renderer/src/lib/md'

// Regression: ISSUE-002 — mermaid flowchart labels with <br> rendered as a broken image
// Found by /qa on 2026-10-21
test('xmlSafeSvg self-closes void tags and numeric-izes &nbsp;', () => {
  assert.equal(xmlSafeSvg('<p>Line1<br>Line2</p>'), '<p>Line1<br/>Line2</p>')
  assert.equal(xmlSafeSvg('<br/>'), '<br/>')
  assert.equal(xmlSafeSvg('<br />'), '<br/>')
  assert.equal(xmlSafeSvg('a&nbsp;b'), 'a&#160;b')
  const ok = '<svg><g class="x"><text>a &amp; b &lt; &#160;</text><br/></g></svg>'
  assert.equal(xmlSafeSvg(ok), ok)
})
