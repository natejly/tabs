import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCatalog, getLocale, loadLocale, msg, pseudo, registerCatalog, resolveLocale, setLocale, t, tn, type Entry } from '../shared/i18n'

test('resolveLocale: system picks the first language with a catalog, never the pseudo-locale', () => {
  assert.equal(resolveLocale('system', ['it-IT', 'en-GB']), 'en')
  assert.equal(resolveLocale(undefined, ['en-XA']), 'en')
  assert.equal(resolveLocale('en-XA', []), 'en-XA')
  assert.equal(resolveLocale('xx', ['en']), 'en')
  assert.equal(resolveLocale('system', ['de-AT']), 'de')
  assert.equal(resolveLocale('system', ['ja-JP']), 'ja')
  // regional and script aliases: any Portuguese is pt-BR, only simplified Chinese is zh-Hans
  for (const tag of ['pt', 'pt-PT', 'pt-BR']) assert.equal(resolveLocale('system', [tag]), 'pt-BR')
  for (const tag of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-Hans-CN']) assert.equal(resolveLocale('system', [tag]), 'zh-Hans')
  for (const tag of ['zh-TW', 'zh-HK', 'zh-Hant', 'zh-Hant-TW']) assert.equal(resolveLocale('system', [tag, 'en']), 'en')
  assert.equal(resolveLocale('zh-Hans', []), 'zh-Hans')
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
  await loadLocale('es')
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

test('a key a locale lacks shows English, a plural falls back to the English forms; catalogs load on demand', async () => {
  await loadLocale('de') // idempotent, so test order does not matter
  assert.ok(getCatalog('de'))
  assert.equal(getCatalog('de')?.['Settings'], 'Einstellungen')
  registerCatalog('de', { 'Save': 'Speichern' })
  setLocale('de')
  try {
    assert.equal(t('Save'), 'Speichern')
    assert.equal(t('Cancel {x}', { x: 1 }), 'Cancel 1')
    assert.equal(tn(1, '{n} file', '{n} files'), '1 file')
    assert.equal(tn(3, '{n} file', '{n} files'), '3 files')
  } finally { setLocale('en') }
  await loadLocale('en') // no loader: a no-op
})

test('every key a shipped locale has keeps the English placeholders, tags and the plural forms the language needs', async () => {
  const { readFileSync } = await import('node:fs')
  const { LOCALES } = await import('../shared/i18n')
  const en = JSON.parse(readFileSync((await import('node:path')).join(process.cwd(), 'i18n/en.json'), 'utf8')) as Record<string, string | { one: string; other: string }>
  const ph = (s: string) => [...new Set(s.match(/\{[A-Za-z0-9_]+\}|<\/?[a-z][a-z0-9]*>/g) ?? [])].sort().join(',')
  const shipped = LOCALES.filter((l) => l.id !== 'en' && !l.pseudo)
  assert.ok(shipped.length >= 10)
  for (const { id } of shipped) {
    await loadLocale(id)
    const cat = getCatalog(id)
    assert.ok(cat, `${id}: no catalog registered`)
    const cats = new Intl.PluralRules(id).resolvedOptions().pluralCategories
    // A key the catalog lacks is allowed (it shows English; scripts/i18n.mjs release-check requires them all before a release). A key it has must be right.
    for (const [k, v] of Object.entries(cat) as [string, Entry][]) {
      const src = en[k]
      assert.ok(src !== undefined, `${id}: not in en.json: ${k}`)
      const forms: string[] = typeof v === 'string' ? [v] : (Object.values(v) as string[])
      assert.ok(forms.length > 0 && forms.every((f) => f.length > 0), `${id}: empty translation for ${k}`)
      if (typeof src !== 'string') {
        assert.ok(typeof v !== 'string', `${id}: plural message needs forms: ${k}`)
        for (const c of cats) assert.ok(v[c as Intl.LDMLPluralRule], `${id}: plural form "${c}" missing in "${k}"`)
      }
      const allowed = typeof src === 'string' ? [ph(src)] : [ph(src.one), ph(src.other)]
      for (const f of forms) assert.ok(allowed.includes(ph(f)), `${id}: placeholders or tags differ in "${k}" => "${f}"`)
    }
  }
})

test('zh-Hans uses mainland wording for rename (重命名, not Taiwan 重新命名)', async () => {
  await loadLocale('zh-Hans')
  const c = getCatalog('zh-Hans') as Record<string, Entry>
  assert.equal(c['Rename'], '重命名')
  for (const v of Object.values(c)) if (typeof v === 'string') assert.ok(!v.includes('重新命名'), v)
})
