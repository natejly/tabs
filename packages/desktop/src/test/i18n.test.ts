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

test('Spanish: system language picks es, plural forms and dates and numbers follow it', async () => {
  const { fmtDate, fmtList, fmtNumber, localeTag } = await import('../shared/i18n')
  assert.equal(resolveLocale('system', ['es-MX', 'en-US']), 'es')
  setLocale('es')
  assert.equal(t('Cancel'), 'Cancelar')
  assert.equal(t('Open link as {name}', { name: 'Safari' }), 'Abrir enlace como Safari')
  assert.equal(tn(1, '{n} item', '{n} items'), '1 elemento')
  assert.equal(tn(3, '{n} item', '{n} items'), '3 elementos')
  assert.equal(tn(1_000_000, '{n} item', '{n} items'), '1.000.000 elementos') // Intl.PluralRules('es') says "many" here; the catalog has the form
  assert.equal(tn(1, 'A download is in progress', '{n} downloads are in progress'), 'Hay una descarga en curso')
  assert.equal(localeTag(), 'es')
  assert.equal(fmtNumber(1234.5), '1234,5')
  assert.match(fmtDate(Date.UTC(2026, 11, 20, 12), { month: 'long', timeZone: 'UTC' }), /diciembre/)
  assert.equal(fmtList(['a', 'b', 'c']), 'a, b y c')
  setLocale('en')
  assert.equal(localeTag(), undefined)
  assert.equal(t('Cancel'), 'Cancel')
})

test('Spanish catalog: every key is a real message and keeps its {placeholders}', async () => {
  const { readFileSync } = await import('node:fs')
  const { ES } = await import('../shared/i18n-es')
  const en = JSON.parse(readFileSync((await import('node:path')).join(process.cwd(), 'i18n/en.json'), 'utf8')) as Record<string, unknown>
  const ph = (s: string) => new Set(s.match(/\{[A-Za-z0-9_]+\}/g) ?? [])
  for (const [k, v] of Object.entries(ES)) {
    assert.ok(k in en, `not in en.json: ${k}`)
    for (const form of typeof v === 'string' ? [v] : Object.values(v)) for (const p of ph(form)) assert.ok(ph(k).has(p), `placeholder ${p} is not in the source: ${k}`)
  }
})
