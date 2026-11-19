import { expect, test } from '../fixtures'

// Electron file:// fetches aren't intercepted by page.route, so stub fetch in the page. The pty websocket is stubbed down so the view polls.
async function stub(page: import('@playwright/test').Page, agentId: string, t: { live: boolean; interactive: boolean }) {
  await page.evaluate(([id, term]) => {
    const w = window as unknown as { __sent: string[] }
    w.__sent = []
    window.WebSocket = class { onerror?: () => void; constructor() { setTimeout(() => this.onerror?.()) } close() {} } as never // the pty stream is down: poll
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.includes('/api/coding/terminals') && !url.includes('/t1/')) return json([{ id: 't1', agentId: id, cli: 'Claude Code', title: 'tui', startedAt: 1, ...term }])
      if (url.includes('/t1/term')) return json({ text: '\x1b[1mhello\x1b[0m\r\n', next: 15, reset: false, source: 'pty' })
      if (url.includes('/t1/input')) { w.__sent.push(typeof init?.body === 'string' ? init.body : ''); return json({ ok: true }) }
      if (url.includes('/t1/')) return json({ ok: true })
      return orig(input, init)
    }
  }, [agentId, t] as const)
  await page.locator(`.rail-bot[data-id="${agentId}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
  await page.getByTestId('computer-view').getByRole('button', { name: 'Terminal' }).click()
}

test('a live interactive terminal renders xterm and takes typing', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await stub(page, env.throwaway, { live: true, interactive: true })
  await expect(page.locator('[data-testid="code-term"] .xterm')).toBeVisible()
  await page.getByTestId('code-term').click()
  await page.keyboard.type('q')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sent: string[] }).__sent.join(''))).toContain('q')
})

test('an ended terminal is read-only', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await stub(page, env.throwaway, { live: false, interactive: true })
  await expect(page.locator('[data-testid="code-term"] .xterm')).toBeVisible()
  await page.getByTestId('code-term').click()
  await page.keyboard.type('q')
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => (window as unknown as { __sent: string[] }).__sent)).toHaveLength(0)
})
