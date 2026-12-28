import { shotPath } from '../shot'
import { expect, test } from '../fixtures'
import { openFolds, openSettingsPage } from '../settingsNav'

/** The settings audit: one home per setting, nothing listed twice, Coding and Usage as pages of their own, and links a person can see. */
test('settings: every row has one home, no label repeats inside a section, and links are readable', async ({ page }) => {
  test.setTimeout(150_000)
  await openSettingsPage(page, 'General')
  const names = await page.locator('.set-nav [role=tab]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')!))
  for (const n of ['Coding agents', 'Usage', 'Connections', 'Serving']) expect(names).toContain(n)
  for (const n of ['Tools', 'Integrations']) expect(names).not.toContain(n)
  const home = new Map<string, string>(), twice: string[] = [], pale: string[] = []
  for (const n of names) {
    await page.locator('.set-nav').getByRole('tab', { name: n, exact: true }).click()
    await expect(page.locator('.settings-page')).toBeVisible()
    await page.waitForTimeout(500)
    await openFolds(page)
    const seen = await page.locator('.settings-page').evaluate((root) => {
      const lum = (c: string): number => { const m = c.match(/[\d.]+/g)!.map(Number); const k = c.startsWith('color(') ? 1 : 255; const f = (v: number) => { const x = v / k; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(m[0]!) + 0.7152 * f(m[1]!) + 0.0722 * f(m[2]!) }
      const under = (e: Element): string => { for (let p: Element | null = e; p; p = p.parentElement) { const b = getComputedStyle(p).backgroundColor; if (!/, 0\)$|\/ 0\)$/.test(b) && b !== 'transparent') return b } return 'rgb(255, 255, 255)' }
      return {
        rows: [...root.querySelectorAll('[data-setting]')].map((e) => e.getAttribute('data-setting')!),
        labels: [...root.querySelectorAll('section.sec')].flatMap((s) => { const l = [...s.querySelectorAll('.set-row-label')].map((x) => x.textContent!); return l.filter((x, i) => l.indexOf(x) !== i) }),
        pale: [...root.querySelectorAll('a.link-btn, button.link-btn')].filter((a) => { const x = lum(getComputedStyle(a).color), y = lum(under(a)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) < 3 }).map((a) => a.textContent!),
      }
    })
    for (const id of new Set(seen.rows)) { const at = home.get(id); if (at) twice.push(`${id}: ${at} and ${n}`); else home.set(id, n) }
    for (const l of seen.labels) twice.push(`"${l}" twice in a section of ${n}`)
    for (const l of seen.pale) pale.push(`${n}: ${l}`)
    if (['Coding agents', 'Connections', 'Browser'].includes(n)) await page.screenshot({ path: shotPath('fix-settings-audit', `${n.toLowerCase()}.png`) })
  }
  expect(twice).toEqual([])
  expect(pale).toEqual([])
  expect(home.size).toBeGreaterThan(120)
})

test('settings: a tool-call choice is one control per kind of chat and survives a reload', async ({ page }) => {
  await openSettingsPage(page, 'Chat')
  const bot = page.locator('[data-setting="appearance.bot-tool-calls"]')
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith('/settings'))
  await bot.getByText('Failures only', { exact: true }).click()
  expect((await saved).ok()).toBe(true) // the server has it before the reload
  await expect(bot.getByRole('radio', { name: 'Failures only' })).toBeChecked()
  await page.reload()
  await openSettingsPage(page, 'Chat')
  await expect(page.locator('[data-setting="appearance.bot-tool-calls"]').getByRole('radio', { name: 'Failures only' })).toBeChecked()
  await expect(page.locator('[data-setting="appearance.code-tool-calls"]').getByRole('radio', { name: 'All' })).toBeChecked()
})
