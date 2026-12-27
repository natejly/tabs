import { expect, expectInside, stubApi, test } from '../fixtures'
import { PANEL } from '../stage'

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
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${size.width}.png` }) }
  const card = page.locator(PANEL).getByRole('region', { name: 'Details', exact: true }).locator('.session-card').filter({ hasText: 'npm run dev' })
  const row = page.locator(PANEL).getByRole('region', { name: 'Computer', exact: true }).locator('.pane-tile').filter({ hasText: 'npm run dev' })
  const waiting = page.getByTestId('bgwork-row').filter({ hasText: 'Waiting on 1 command' }) // in a small window the open panel hides the chat, which stays mounted
  const cancel = row.getByRole('button', { name: 'Cancel' })
  /** Loads the app with the job in state `s`, reads its card in Details, then opens the Computer panel from it. */
  const open = async (s: typeof state, word: string | null) => {
    state = s
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator(`.rail [data-id="${agentId}"]`).click()
    if (!(await card.isVisible())) await page.keyboard.press('ControlOrMeta+Shift+i')
    if (word) await expect(card).toContainText(word)
    await expect(card.getByRole('img', { name: 'Running' })).toHaveCount(word ? 0 : 1)
    await expect(waiting.getByTestId('bgwork-stop'), 'the row above the message box says how the stop goes').toHaveText(word === 'Stopping' ? word : 'Stop')
    await expect(waiting.getByTestId('bgwork-failed')).toHaveText(word === 'May still be running' ? ['May still be running: npm run dev'] : [])
    await shot(`details-${word ?? 'Running'}`)
    await card.click()
    await expect(row).toContainText(word ?? 'Running')
    await row.scrollIntoViewIfNeeded()
    await shot(`computer-${word ?? 'Running'}`)
    await expectInside(cancel, row, 'the button is inside the card, not cut off')
  }

  await open({}, null)
  await cancel.click()
  await expect.poll(() => stops).toBe(1)

  await open({ stoppingAt: now }, 'Stopping')
  await expect(cancel).toHaveAttribute('aria-busy', 'true')
  await cancel.click({ force: true })

  await open({ stoppingAt: now, stopFailedAt: now }, 'May still be running')
  expect(stops, 'a stop under way is not asked for again').toBe(1)
  await row.hover()
  await expect(row.getByText('May still be running')).toBeVisible()
  await cancel.click()
  await expect.poll(() => stops).toBe(2)
})
