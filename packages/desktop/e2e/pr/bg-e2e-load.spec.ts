import { test, expect } from '@playwright/test'
import { openSettingsPage } from '../settingsNav'
import { LOCALES, getCatalog, loadLocale } from '../../src/shared/i18n'

// BG-E2E: Playwright loads TypeScript through Node's ESM loader, which refuses a bare JSON import
// ("needs an import attribute of type: json"). The locale catalogs must load under that loader.
test('every locale catalog loads under the Playwright loader', async () => {
  expect(typeof openSettingsPage).toBe('function')
  const ids = LOCALES.filter((l) => l.id !== 'en' && !l.pseudo).map((l) => l.id)
  expect(ids.length).toBe(10)
  for (const id of ids) {
    await loadLocale(id)
    const c = getCatalog(id)
    expect(c, id).toBeTruthy()
    expect(Object.keys(c!).length, id).toBeGreaterThan(0)
  }
})
