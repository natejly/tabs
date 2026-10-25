import { expect, test } from '../fixtures'

async function openComputer(page: import('@playwright/test').Page, id: string) {
  await page.locator(`.rail-bot[data-id="${id}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
}

test('Computer opens on Terminal with an empty state, and Screen is one click away', async ({ page, env }) => {
  await openComputer(page, env.throwaway)
  const view = page.getByTestId('computer-view')
  await expect(view.getByRole('button', { name: 'Terminal' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('No terminal sessions')).toBeVisible()
  await view.getByRole('button', { name: 'Screen' }).click()
  await expect(view.getByRole('button', { name: 'Screen' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('No terminal sessions')).toHaveCount(0)
})

test('a coding terminal gets a tab; detach hides it and Take control is off by default', async ({ page, env }) => {
  await page.route('**/api/coding/terminals?*', (r) => r.fulfill({ json: [{ id: 't1', agentId: env.throwaway, cli: 'Claude Code', title: 'fix login bug', startedAt: 1, live: true, interactive: true }] }))
  await page.route('**/api/coding/terminals/t1/term*', (r) => r.fulfill({ json: { text: 'hello\r\n', next: 7, reset: false, source: 'pty' } }))
  await openComputer(page, env.throwaway)
  await expect(page.getByRole('tab', { name: 'Claude Code · fix login bug' })).toBeVisible()
  await expect(page.getByTestId('code-term')).toBeVisible()
  await expect(page.getByLabel('Take control')).not.toBeChecked()
  await page.getByRole('button', { name: 'Detach' }).click()
  await expect(page.getByTestId('code-term')).toHaveCount(0)
  await expect(page.getByText('The session keeps running.')).toBeVisible()
})

test('input is only sent after Take control', async ({ page, env }) => {
  const sent: string[] = []
  await page.route('**/api/coding/terminals?*', (r) => r.fulfill({ json: [{ id: 't1', agentId: env.throwaway, cli: 'Cursor', title: 'refactor', startedAt: 1, live: true, interactive: true }] }))
  await page.route('**/api/coding/terminals/t1/term*', (r) => r.fulfill({ json: { text: '', next: 0, reset: false, source: 'pty' } }))
  await page.route('**/api/coding/terminals/t1/resize', (r) => r.fulfill({ json: { ok: true } }))
  await page.route('**/api/coding/terminals/t1/input', (r) => { sent.push(r.request().postData() ?? ''); return r.fulfill({ json: { ok: true } }) })
  await openComputer(page, env.throwaway)
  await page.getByTestId('code-term').click()
  await page.keyboard.type('x')
  expect(sent).toHaveLength(0)
  await page.getByLabel('Take control').check()
  await page.getByTestId('code-term').click()
  await page.keyboard.type('y')
  await expect.poll(() => sent.join('')).toContain('y')
})
