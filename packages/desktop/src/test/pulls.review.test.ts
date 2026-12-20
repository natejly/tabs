import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ignoreWhitespace } from '../renderer/src/plugins/pulls/diffws'
import { addToChat, fixChecks } from '../renderer/src/plugins/pulls/handoff'

test('ignoreWhitespace turns a whitespace-only replacement into context and keeps real changes', () => {
  const p = '@@ -1,3 +1,3 @@\n a\n-  b  c\n+b c\n-x\n+y\n d'
  assert.equal(ignoreWhitespace(p), '@@ -1,3 +1,3 @@\n a\n b c\n-x\n+y\n d')
})

test('hand-off text names the pull request and fences the comment', () => {
  const p = { repo: 'o/r', number: 4, url: 'https://github.com/o/r/pull/4', head: 'f', base: 'main' }
  assert.match(addToChat(p, [{ who: 'u', body: 'use ```x```', path: 'a.ts', line: 3 }]), /u wrote on a\.ts:3:\n````\nuse ```x```\n````/)
  assert.match(fixChecks(p, [{ name: 'build', url: '' }]), /- build$/)
})
