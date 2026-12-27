import { expect, stubApi, test } from '../fixtures'
import type { Locator } from '@playwright/test'
import { openStagePanel } from '../stage'

// Stopping a background command in a Bot's computer: the row stays until the computer confirms, and says so while it waits.
// /api/tasks is stubbed (no container runs here); the real stop is covered by server/src/jobs.test.ts. STOP_SHOTS=<dir> saves screenshots.
const SHOTS = process.env.STOP_SHOTS

test('a job being stopped reads Stopping until its computer confirms, and says when it may still be running', async ({ page, env, size }) => {
  const agentId = env.throwaway, now = Date.now()
  let state: { stoppingAt?: number; stopFailedAt?: number } = {}, stops = 0
  await stubApi(page, /^\/api\/tasks(\/job1\/cancel)?$/, ({ method }) => {
    if (method === 'POST') { stops++; return { json: { cancelled: true } } }
    return { json: [{ id: 'job1', agentId, kind: 'shell', title: 'npm run dev', status: 'running', where: 'box', pid: 4242, startedAt: now - 90_000, ...state }] }
  })
  const open = async (s: typeof state, panel: 'Details' | 'Computer'): Promise<Locator> => {
    state = s
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail [data-id="${agentId}"]`).click()
    return (await openStagePanel(page, panel)).locator('.session-card, .pane-tile').filter({ hasText: 'npm run dev' })
  }
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${size.width}.png` }) }

  const card = await open({ stoppingAt: now }, 'Details')
  await expect(card).toContainText('Stopping')
  await expect(card.getByRole('img', { name: 'Running' })).toHaveCount(0)
  await shot('details')

  const row = await open({}, 'Computer'), cancel = row.getByRole('button', { name: 'Cancel' })
  await expect(row).toContainText('Running')
  await cancel.click()
  await expect.poll(() => stops).toBe(1)

  await open({ stoppingAt: now }, 'Computer')
  await expect(row).toContainText('Stopping')
  await expect(cancel).toHaveAttribute('aria-busy', 'true')
  await cancel.click({ force: true })
  await shot('stopping')

  await open({ stoppingAt: now, stopFailedAt: now }, 'Computer')
  expect(stops, 'a stop under way is not asked for again').toBe(1)
  await expect(row).toContainText('May still be running')
  await shot('stuck')
  await cancel.click()
  await expect.poll(() => stops).toBe(2)
})
