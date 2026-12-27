import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const openSettings = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'general') // the one check-in switch is on General
}

test('General shows the check-in switch and Check every; Run a check now is Dev mode', async ({ page, env }) => {
  await openSettings(page)
  const sw = page.getByRole('switch', { name: 'Check my mail and calendar' })
  await expect(sw).not.toBeChecked() // off until the owner turns it on
  const every = page.getByRole('combobox', { name: 'Check every' })
  await expect(every).toBeDisabled()
  await Promise.all([page.waitForResponse((r) => r.url().includes('/api/proactive/config') && r.request().method() === 'PUT' && r.ok()), sw.click()])
  await expect(sw).toBeChecked()
  await expect(every).toHaveValue('3')
  await expect(every.locator('option')).toHaveText(['1 hour', '2 hours', '3 hours', '4 hours', '6 hours', '12 hours'])
  await Promise.all([page.waitForResponse((r) => r.url().includes('/api/proactive/config') && r.request().method() === 'PUT' && r.ok()), every.selectOption('6')]) // the control shows 6 at once; reload only after the server has it
  await expect(every).toHaveValue('6')
  await expect.poll(async () => ((await (await fetch(`${env.url}/api/proactive/config`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { everyHours: number }).everyHours).toBe(6) // the select is local state until the PUT lands: a reload before it read 3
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
  await page.getByRole('switch', { name: 'Check my mail and calendar' }).click()
  await expect(page.getByRole('switch', { name: 'Check my mail and calendar' })).not.toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Check every' })).toBeDisabled()
  await page.getByRole('switch', { name: 'Check my mail and calendar' }).click()
  await page.getByRole('combobox', { name: 'Check every' }).selectOption('3')
})

test('a notice card url action opens outside the app instead of calling the action', async ({ page, env }) => {
  // The Inbox is gone: a proactive nudge is a core.notice card in the Bot's chat.
  const url = 'https://mail.google.com/mail/?authuser=me%40x.co#inbox/t1'
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const data = {
    id: 'nudge:gmail:a:t1', pluginId: 'proactive', kind: 'info', title: 'Sam is waiting on you: References', summary: 'Sam asked · next: Reply', createdAt: Date.now(), actionable: true, read: false, archived: false,
    actions: [{ id: 'remind', label: 'Remind me' }, { id: 'open', label: 'Open mail', url }, { id: 'done', label: 'Done' }],
  }
  const entries = [{ seq: 1, updatedSeq: 1, entryId: 'nudge1', agentId: env.throwaway, sessionId, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'core', type: 'core.notice', state: 'active', fallback: 'Sam is waiting on you', data } }]
  // Electron file:// fetches aren't intercepted by page.route, so stub fetch in the page.
  await page.addInitScript(({ id, entries }) => {
    const real = window.fetch.bind(window)
    const w = window as unknown as { __acted: number }
    w.__acted = 0
    // The page is shared by later specs: only stub while this test's flag is set (the fixture clears localStorage next test).
    window.fetch = (input, init) => {
      if (!localStorage.getItem('pw-proactivity')) return real(input, init)
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } }))
      if (u.includes(`/api/agents/${id}/transcript`)) return json({ entries })
      if (/\/api\/widgets\/nudge1\/action$/.test(u)) { w.__acted++; return json({ entry: { ...entries[0], body: { ...entries[0]!.body, state: 'done' } } }) }
      return real(input, init)
    }
  }, { id: env.throwaway, entries })
  const acted = () => page.evaluate(() => (window as unknown as { __acted: number }).__acted)
  await page.evaluate(() => localStorage.setItem('pw-proactivity', '1'))
  await env.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = async (u: string) => { g.__opened.push(u) }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.getByText('Sam is waiting on you: References')).toBeVisible()
  await page.getByRole('button', { name: 'Open mail' }).click()
  await expect.poll(() => env.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)).toEqual([url])
  expect(await acted()).toBe(0)
  await page.getByRole('button', { name: 'Done' }).click()
  await expect.poll(acted).toBe(1)
  await page.evaluate(() => window.desktop.setDevMode(false))
})
