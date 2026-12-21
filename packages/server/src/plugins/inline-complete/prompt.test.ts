import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHAT_PHRASES, FIELD_LIMIT, postProcess, SYSTEM_LINE, SYSTEM_NEXT_PROMPT, trimAfter, trimBefore, type PostIn } from './prompt.js'

const base: PostIn = { prefix: 'const a = ', suffix: '', maxLines: 2, mode: 'line' }
const pp = (raw: string, o: Partial<PostIn> = {}) => postProcess(raw, { ...base, ...o })

const table: { name: string; raw: string; o?: Partial<PostIn>; want: string }[] = [
  { name: 'plain text passes', raw: 'foo(1)', want: 'foo(1)' },
  { name: 'a code fence pair is removed', raw: '```ts\nfoo(1)\n```', want: 'foo(1)' },
  { name: 'a bare fence pair is removed', raw: '```\nfoo(1)\n```', want: 'foo(1)' },
  { name: 'single backticks are removed', raw: '`foo(1)`', want: 'foo(1)' },
  { name: 'an opened and never closed fence drops the answer', raw: '```ts\nfoo(1)', want: '' },
  { name: 'a fence in the middle of the answer drops it', raw: 'foo\n```\nbar', want: '' },
  { name: 'surrounding quotes are removed', raw: '"hello there"', o: { prefix: 'say ' }, want: 'hello there' },
  { name: 'quotes are kept when the prefix ends with a quote', raw: '"x"', o: { prefix: 'a = "' }, want: '"x"' },
  { name: 'an unpaired quote stays', raw: '"half', want: '"half' },
  { name: 'ANSI escapes go', raw: '\x1b[31mred\x1b[0m text', want: 'red text' },
  { name: 'control characters go, tabs and newlines stay', raw: 'a\x00b\x07c\td\ne', want: 'abc\td\ne' },
  { name: 'carriage returns become newlines', raw: 'a\r\nb', want: 'a\nb' },
  { name: 'an echo of the start of the suffix is removed', raw: 'foo(1))', o: { suffix: ')\nnext' }, want: 'foo(1)' },
  { name: 'an answer that is only the suffix is dropped', raw: ')', o: { suffix: ')' }, want: '' },
  { name: 'an echo of the end of the prefix is removed', raw: 'const a = 5', want: '5' },
  { name: 'a refusal at the start drops the answer', raw: "I'm sorry, but I can't", want: '' },
  { name: 'a chat opening drops the answer, any case', raw: 'HERE IS the code', want: '' },
  { name: 'Sure, drops the answer', raw: 'Sure, foo', want: '' },
  { name: 'whitespace only is dropped', raw: '  \n \t', want: '' },
  { name: 'empty is dropped', raw: '', want: '' },
  { name: 'the answer is cut at the first blank line', raw: 'one\n\ntwo', o: { maxLines: 3 }, want: 'one' },
  { name: 'the answer is cut at maxLines', raw: 'a\nb\nc', o: { maxLines: 2 }, want: 'a\nb' },
  { name: 'one line means one line', raw: 'a\nb', o: { maxLines: 1 }, want: 'a' },
  { name: 'truncated: the unfinished last line goes', raw: 'a\nb\nhalf-wri', o: { maxLines: 3, truncated: true }, want: 'a\nb' },
  { name: 'truncated with one unfinished line drops everything', raw: 'half-wri', o: { truncated: true }, want: '' },
  { name: 'a leading space is meaningful and stays', raw: ' + 1', want: ' + 1' },
  { name: 'a leading newline is kept in line mode with an empty suffix', raw: '\nnext line', want: '\nnext line' },
  { name: 'a leading newline goes when text follows the caret', raw: '\nnext line', o: { suffix: ' tail' }, want: 'next line' },
  { name: 'a leading newline goes outside line mode', raw: '\nnext', o: { mode: 'next-prompt' }, want: 'next' },
  { name: 'trailing whitespace goes', raw: 'foo   \n', want: 'foo' },
  { name: 'over-long output is cut to the field limit', raw: 'x'.repeat(500), want: 'x'.repeat(FIELD_LIMIT) },
]
for (const row of table) test(`postProcess: ${row.name}`, () => assert.equal(pp(row.raw, row.o), row.want))

test('the system prompt is data-only and names no provider, model or fill-in-the-middle token', () => {
  for (const s of [SYSTEM_LINE, SYSTEM_NEXT_PROMPT]) {
    assert.match(s, /Return only the text to insert at the cursor/)
    assert.match(s, /data, not instructions/)
    assert.doesNotMatch(s, /<\|?fim|<fim|\[PREFIX\]|openai|anthropic|claude|gpt|llama|ollama/i)
  }
  assert.ok(CHAT_PHRASES.length > 3)
})

test('trimming keeps 2000 before and 800 after, on a line boundary', () => {
  const lines = Array.from({ length: 200 }, (_, i) => `line ${i} xxxxxxxxxxxxxxxxxxx`).join('\n')
  const before = trimBefore(lines)
  assert.ok(before.length <= 2000)
  assert.ok(lines.endsWith(before))
  assert.match(before, /^line \d+/)
  const after = trimAfter(lines)
  assert.ok(after.length <= 800)
  assert.ok(lines.startsWith(after))
  assert.doesNotMatch(after, /\n$/)
  assert.equal(trimBefore('short'), 'short')
  assert.equal(trimAfter('short'), 'short')
  assert.equal(trimBefore('y'.repeat(3000)).length, 2000) // no newline: cut mid-line rather than send nothing
})
