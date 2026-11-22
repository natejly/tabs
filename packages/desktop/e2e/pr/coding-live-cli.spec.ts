import { expect, test } from '../fixtures'

async function openComputer(page: import('@playwright/test').Page, id: string) {
  await page.locator(`.rail-bot[data-id="${id}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
}

test('Computer opens on Screen by default, and Terminal is one click away', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await openComputer(page, env.throwaway)
  const view = page.getByTestId('computer-view')
  await expect(view.getByRole('button', { name: 'Screen' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('No terminal sessions')).toHaveCount(0)
  await view.getByRole('button', { name: 'Terminal' }).click()
  await expect(view.getByRole('button', { name: 'Terminal' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('No terminal sessions')).toBeVisible()
})

test('a coding terminal gets a tab; detach hides it and there is no Take control toggle', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  // Electron file:// fetches aren't intercepted by page.route, so stub fetch in the page.
  await page.evaluate((agentId) => {
    window.WebSocket = class { onerror?: () => void; constructor() { setTimeout(() => this.onerror?.()) } close() {} } as never // the pty stream is down: poll
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.includes('/api/coding/terminals') && !url.includes('/t1/')) return json([{ id: 't1', agentId, cli: 'Claude Code', title: 'fix login bug', startedAt: 1, live: true, interactive: true }])
      if (url.includes('/api/coding/terminals/t1/')) return json(url.includes('/term') ? { text: 'hello\r\n', next: 7, reset: false, source: 'pty' } : { ok: true })
      return orig(input, init)
    }
  }, env.throwaway)
  await openComputer(page, env.throwaway)
  await page.getByTestId('computer-view').getByRole('button', { name: 'Terminal' }).click()
  await expect(page.getByRole('tab', { name: 'Claude Code · fix login bug' })).toBeVisible()
  await expect(page.getByTestId('code-term')).toBeVisible()
  await expect(page.getByLabel('Take control')).toHaveCount(0)
  await page.getByRole('button', { name: 'Detach' }).click()
  await expect(page.getByTestId('code-term')).toHaveCount(0)
  await expect(page.getByText('The session keeps running.')).toBeVisible()
})

test('typing into a live interactive terminal sends input directly', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.evaluate((agentId) => {
    window.WebSocket = class { onerror?: () => void; constructor() { setTimeout(() => this.onerror?.()) } close() {} } as never // the pty stream is down: poll
    const w = window as unknown as { __sent: string[] }
    w.__sent = []
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.includes('/api/coding/terminals') && !url.includes('/t1/')) return json([{ id: 't1', agentId, cli: 'Cursor', title: 'refactor', startedAt: 1, live: true, interactive: true }])
      if (url.includes('/api/coding/terminals/t1/term')) return json({ text: '', next: 0, reset: false, source: 'pty' })
      if (url.includes('/api/coding/terminals/t1/resize')) return json({ ok: true })
      if (url.includes('/api/coding/terminals/t1/input')) { w.__sent.push(typeof init?.body === 'string' ? init.body : ''); return json({ ok: true }) }
      return orig(input, init)
    }
  }, env.throwaway)
  await openComputer(page, env.throwaway)
  await page.getByTestId('computer-view').getByRole('button', { name: 'Terminal' }).click()
  await page.getByTestId('code-term').click()
  await page.keyboard.type('y')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sent: string[] }).__sent.join(''))).toContain('y')
})
