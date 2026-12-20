import assert from 'node:assert/strict'
import { test } from 'node:test'
import { check, outputLine, parseSchema } from './typedoutput.js'

const schema = { type: 'object', required: ['ok', 'files'], properties: { ok: { type: 'boolean' }, files: { type: 'array', items: { type: 'string' } } }, additionalProperties: false }
test('typed output: fits, misfits, missing, bad schema', () => {
  const msg = (j: string) => ({ outputSchema: schema, lastText: `Done.\n\`\`\`json\n${j}\n\`\`\``, result: undefined }) as never
  assert.equal(outputLine(msg('{"ok":true,"files":["a"]}')), 'output: {"ok":true,"files":["a"]}')
  assert.match(outputLine(msg('{"ok":"yes","files":[1]}'))!, /\$\.ok: expected boolean.*\$\.files\[0\]: expected string/)
  assert.match(outputLine(msg('{"ok":true}'))!, /missing "files"/)
  assert.match(outputLine({ outputSchema: schema, lastText: 'no block' } as never)!, /none/)
  assert.equal(outputLine({ lastText: 'x' } as never), undefined)
  assert.deepEqual(check(3, { type: 'integer', maximum: 2 }), ['$: above 2'])
  assert.ok(parseSchema('[1]').error && parseSchema({ type: 'x'.repeat(5000) }).error && parseSchema(undefined).error === undefined)
})
