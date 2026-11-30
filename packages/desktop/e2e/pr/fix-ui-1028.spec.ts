import { test, expect } from '../fixtures'
import type { Page } from '@playwright/test'

const item = (id: string, title: string) => ({ id, kind: 'claude-code', title, agentName: 'Bot 01', detail: 'feat/x · worktree', interruptedAt: Date.now() - 120_000, status: 'interrupted' })

/**
 * Seeds interrupted items by wrapping fetch in the page. (route.fulfill is not usable here: in this Electron setup the file:// renderer
 * sees fulfilled responses as status 0.) Returns a reader for the mutating calls the page made.
 */
async function stub(page: Page, count: number) {
  const items = Array.from({ length: count }, (_, i) => item(`r${i + 1}`, `Item ${i + 1}`))
  await page.addInitScript((seed) => {
    let list = seed as { id: string }[]
    const calls: string[] = []
    ;(window as any).__recCalls = calls
    const real = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (!url.pathname.startsWith('/api/recovery')) return real(input, init)
      const res = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })
      if ((init?.method ?? 'GET') !== 'GET') calls.push(url.pathname)
      if (url.pathname.endsWith('/resume-all')) { const results = list.map((i) => ({ id: i.id, ok: true })); list = []; return res({ results }) }
      return res({ items: list, autoResume: 'ask' })
    }
  }, items)
  return () => page.evaluate(() => (window as any).__recCalls as string[])
}

test.describe('recovery banner', () => {
  test('singular and plural text', async ({ page, boot }) => {
    await stub(page, 1)
    await boot()
    await expect(page.locator('.recovery-banner')).toContainText('1 item was interrupted.')
  })

  test('Review opens Routines > Interrupted work (normal click)', async ({ page, boot }) => {
    await stub(page, 2)
    await boot()
    const banner = page.locator('.recovery-banner')
    await expect(banner).toContainText('2 items were interrupted.')
    await banner.getByRole('button', { name: 'Review' }).click()
    await expect(page.locator('[data-setting="routines.recovery"]')).toBeVisible()
    await expect(page.locator('.recovery-row')).toHaveCount(2)
  })

  test('Later hides the banner (normal click)', async ({ page, boot }) => {
    await stub(page, 2)
    await boot()
    const banner = page.locator('.recovery-banner')
    await expect(banner).toBeVisible()
    await banner.getByRole('button', { name: 'Later' }).click()
    await expect(banner).toHaveCount(0)
  })

  test('Dismiss (x) hides the banner (normal click)', async ({ page, boot }) => {
    await stub(page, 2)
    await boot()
    const banner = page.locator('.recovery-banner')
    await expect(banner).toBeVisible()
    await banner.getByRole('button', { name: 'Dismiss' }).click()
    await expect(banner).toHaveCount(0)
  })

  test('Resume all calls the server and clears the banner (normal click)', async ({ page, boot }) => {
    const calls = await stub(page, 2)
    await boot()
    const banner = page.locator('.recovery-banner')
    await banner.getByRole('button', { name: 'Resume all' }).click()
    await expect(banner).toHaveCount(0)
    expect((await calls()).some((c) => c.endsWith('/resume-all'))).toBe(true)
  })
})

test.describe('composer avatar', () => {
  test('quick panel pill shows an Avatar, not the legacy robot emoji', async ({ page }) => {
    // Every Bot comes back with the legacy emoji, as an old server would send it.
    await page.addInitScript(() => {
      const real = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const res = await real(input, init)
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        if (url.pathname !== '/api/agents' || (init?.method ?? 'GET') !== 'GET') return res
        const body = await res.json()
        const list = (Array.isArray(body) ? body : body.agents).map((a: object) => ({ ...a, emoji: '🤖' }))
        return new Response(JSON.stringify(Array.isArray(body) ? list : { ...body, agents: list }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
    })
    await page.evaluate(() => { location.hash = '#/quick' })
    await page.reload() // main.tsx picks the quick window from the hash at load
    const pill = page.locator('.quick-bot')
    await expect(pill).toBeVisible()
    await expect(pill.locator('.quick-bot-name')).not.toBeEmpty()
    expect(await pill.innerText()).not.toContain('🤖')
    await expect(pill.locator('option').first()).toBeAttached() // the list arrives after the pill renders ('Bot' fallback name)
    const labels = await pill.locator('option').allInnerTexts()
    for (const l of labels) expect(l).not.toContain('🤖')
    await page.evaluate(() => { location.hash = '' })
  })
})
