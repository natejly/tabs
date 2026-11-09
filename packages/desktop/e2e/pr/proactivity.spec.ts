import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const openSettings = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Notifications')
}

test('Settings shows Proactive check-ins and Check every; Run a check now is Dev mode', async ({ page }) => {
  await openSettings(page)
  const sw = page.getByRole('switch', { name: 'Proactive check-ins' })
  await expect(sw).toBeChecked()
  const every = page.getByRole('combobox', { name: 'Check every' })
  await expect(every).toHaveValue('3')
  await expect(every.locator('option')).toHaveText(['1 hour', '2 hours', '3 hours', '4 hours', '6 hours', '12 hours'])
  await every.selectOption('6')
  await expect(every).toHaveValue('6')
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettings(page)
  await expect(page.getByRole('combobox', { name: 'Check every' })).toHaveValue('6')
  await expect(page.getByRole('button', { name: 'Run now' })).toHaveCount(0) // Dev mode only
  await page.evaluate(() => window.desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettings(page)
  await expect(page.getByText('Run a check now')).toBeVisible()
  await page.getByRole('button', { name: 'Run now' }).click()
  await expect(page.getByText('Nothing new')).toBeVisible()
  await page.getByRole('switch', { name: 'Proactive check-ins' }).click()
  await expect(page.getByRole('switch', { name: 'Proactive check-ins' })).not.toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Check every' })).toBeDisabled()
  await page.getByRole('switch', { name: 'Proactive check-ins' }).click()
  await page.getByRole('combobox', { name: 'Check every' }).selectOption('3')
})

test('an Inbox url action opens outside the app instead of calling the action', async ({ page, env }) => {
  const url = 'https://mail.google.com/mail/?authuser=me%40x.co#inbox/t1'
  const item = {
    id: 'nudge:gmail:a:t1', pluginId: 'proactive', agentId: env.throwaway, kind: 'info', title: 'Sam is waiting on you: References', summary: 'Sam asked · next: Reply',
    createdAt: Date.now(), actionable: true, href: `chat/${env.throwaway}`, read: false, archived: false,
    actions: [{ id: 'remind', label: 'Remind me' }, { id: 'open', label: 'Open mail', url }, { id: 'done', label: 'Done' }],
  }
  // Electron file:// fetches aren't intercepted by page.route, so stub fetch in the page.
  await page.addInitScript((it) => {
    const real = window.fetch.bind(window)
    const w = window as unknown as { __acted: number }
    w.__acted = 0
    // The page is shared by later specs: only stub while this test's flag is set (the fixture clears localStorage next test).
    window.fetch = (input, init) => {
      if (!localStorage.getItem('pw-proactivity')) return real(input, init)
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } }))
      if (/\/api\/inbox\?/.test(u)) return json({ items: [it], unread: 1 })
      if (/\/api\/inbox\/[^/]+\/action$/.test(u)) { w.__acted++; return json({ ok: true }) }
      return real(input, init)
    }
  }, item)
  const acted = () => page.evaluate(() => (window as unknown as { __acted: number }).__acted)
  await page.evaluate(() => localStorage.setItem('pw-proactivity', '1'))
  await env.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = async (u: string) => { g.__opened.push(u) }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Inbox' }).first().click()
  await expect(page.getByText('Sam is waiting on you: References')).toBeVisible()
  await page.getByRole('button', { name: 'Open mail' }).click()
  await expect.poll(() => env.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)).toEqual([url])
  expect(await acted()).toBe(0)
  await page.getByRole('button', { name: 'Done' }).click()
  await expect.poll(acted).toBe(1)
  await page.evaluate(() => window.desktop.setDevMode(false))
})
