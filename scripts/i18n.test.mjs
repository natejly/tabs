import assert from 'node:assert/strict'
import { test } from 'node:test'
import { jsxCollapse, scan, transform, used } from './i18nScan.mjs'

const run = (src) => transform('a.tsx', src, './shared/i18n').text

test('jsxCollapse follows JSX whitespace rules', () => {
  assert.equal(jsxCollapse('\n   Hello\n   world  \n'), 'Hello world')
})

test('codemod wraps text, attributes, plain props and merges {expr} into placeholders', () => {
  const out = run(`const A = () => <Row label="Chat width" desc={'Wide'}>Delete {item.name}?\n</Row>\nconst o = () => ({ label: 'Narrow' })\n`)
  assert.match(out, /label=\{t\('Chat width'\)\}/)
  assert.match(out, /desc=\{t\('Wide'\)\}/)
  assert.match(out, /\{t\('Delete \{name\}\?', \{ name: item\.name \}\)\}/)
  assert.match(out, /label: t\('Narrow'\)/)
  assert.match(out, /^import \{ t \} from '\.\/shared\/i18n'/m)
})

test('module-level constants become getters; mixed text/element content and code are left alone', () => {
  assert.match(run(`const O = [{ label: 'Off' }]`), /get label\(\) \{ return t\('Off'\) \}/)
  const src = `const A = () => <p>Press <kbd>Cmd</kbd> now <code>npm test</code></p>`
  assert.deepEqual(scan('a.tsx', src).map((f) => f.kind), ['mixed', 'mixed'])
  assert.equal(scan('a.tsx', `const A = () => <pre>Some code here</pre>`).length, 0)
})

test('already translated text, i18n-ignore and non-words are not findings; used() lists t/tn/msg messages', () => {
  const src = `const A = () => <p title={t('Hi there')}>{t('Hello')}<i>x</i>{/* i18n-ignore */}</p>\n// i18n-ignore\nconst B = () => <b>Skip me</b>`
  assert.equal(scan('a.tsx', src).length, 0)
  assert.deepEqual(used('a.ts', `t('One'); tn(n, '{n} file', '{n} files'); msg('Three')`), [{ msg: 'One' }, { msg: '{n} files', one: '{n} file' }, { msg: 'Three' }])
})
