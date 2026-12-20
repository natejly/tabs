import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getLocale, msg, pseudo, registerCatalog, resolveLocale, setLocale, t, tn } from '../shared/i18n'

test('resolveLocale: system picks the first language with a catalog, never the pseudo-locale', () => {
  assert.equal(resolveLocale('system', ['fr-FR', 'en-GB']), 'en')
  assert.equal(resolveLocale(undefined, ['en-XA']), 'en')
  assert.equal(resolveLocale('en-XA', []), 'en-XA')
  assert.equal(resolveLocale('xx', ['en']), 'en')
})

test('t and tn: English is the key, vars fill, plurals follow the locale', () => {
  setLocale('en')
  assert.equal(t('Hello {name}', { name: 'Ada' }), 'Hello Ada')
  assert.equal(t('Not in any catalog'), 'Not in any catalog')
  assert.equal(tn(1, '{n} file', '{n} files'), '1 file')
  assert.equal(tn(1200, '{n} file', '{n} files'), '1,200 files')
  registerCatalog('en', { 'Save': 'Guardar', '{n} files': { one: '{n} archivo', other: '{n} archivos' } })
  assert.equal(t('Save'), 'Guardar')
  assert.equal(tn(1, '{n} file', '{n} files'), '1 archivo')
  assert.equal(tn(3, '{n} file', '{n} files'), '3 archivos')
  registerCatalog('en', {})
  assert.equal(msg('Kept'), 'Kept')
})

test('pseudo-locale keeps placeholders and lengthens text', () => {
  assert.equal(pseudo('Hi {name}'), '[Ĥí {name}·]')
  setLocale('en-XA')
  assert.equal(getLocale(), 'en-XA')
  assert.equal(t('Save {n}', { n: 2 }), '[Šáṽé 2··]')
  assert.match(tn(2, '{n} file', '{n} files'), /^\[2 /)
  setLocale('en')
})
