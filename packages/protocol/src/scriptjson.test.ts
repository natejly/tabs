import assert from 'node:assert/strict'
import { test } from 'node:test'
import { jsonForScript } from './scriptjson'

// What the sheet does: the value goes between <script> tags. The tag-closing and separator characters must never appear raw, and the value must come back unchanged.
test('JSON inside a script cannot close it or break the line', () => {
  for (const v of ['</script><script>alert(1)</script>', '</SCRIPT >', '<!-- <script>', 'a\u2028b\u2029c', '&lt;', { k: '</script>' }, ['<>&'], 'x'.repeat(10) + '\u0000']) {
    const out = jsonForScript(v)
    assert.doesNotMatch(out, /[<>&\u2028\u2029]/, out)
    assert.deepEqual(JSON.parse(out), v)
    assert.deepEqual(new Function('return ' + out)(), v) // the same text read as a script literal
  }
  assert.ok(JSON.stringify('<' + '/script>').includes('<' + '/script>')) // what the sheets used before
  assert.equal(jsonForScript(undefined), 'null')
})
