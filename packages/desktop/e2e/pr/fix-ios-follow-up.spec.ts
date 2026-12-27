import { deleteBotsItCreates, expect, test, SHOWN_CHAT } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'

deleteBotsItCreates()

// "Run now" with other runs of the same routine around it (its schedule, a webhook): the toast is about the run the click started.
const report = (match: string, message: string) => ({ match, steps: [{ tool: 'routine_report', input: { message }, holdMs: 4000 }] }) // 4 s of work, then the report ends the run
let before = ''
test.beforeEach(({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ early: report('follow-up first', 'Earlier result'), click: report('follow-up second', 'Clicked result'), late: report('follow-up third', 'Later result'), ...JSON.parse(before) }))
})
test.afterEach(({ env }) => { writeFileSync(env.fakeScript, before) })

test('Run now between two other runs: Running until the click\'s own run ends, then a toast with that run\'s result', async ({ page, env }) => {
  test.slow()
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(r.ok, `${method} ${path}`).toBe(true)
    return r.json() as Promise<any>
  }
  const bot = await call('POST', '/api/agents', { name: 'Follow Bot' })
  const routine = `/api/routines/${(await call('POST', '/api/routines', { agentId: bot.id, name: 'Follow brief', prompt: 'follow-up first', trigger: { kind: 'cron', cron: '0 9 * * 1-5' } })).id}`
  const statuses = async (): Promise<string[]> => (await call('GET', `${routine}/runs`)).map((r: { status: string }) => r.status) // newest first

  await page.reload(); await page.locator('.rail').waitFor() // the app reads routines at load
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Follow Bot'); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
  const pane = page.getByRole('region', { name: 'Details' })
  if (!(await pane.isVisible())) await page.keyboard.press('ControlOrMeta+Shift+i')
  const running = pane.getByRole('status').filter({ hasText: 'Running…' })

  // A run starts through the API, so this window did not click it; each run says what the prompt was when it began.
  await call('POST', `${routine}/run`)
  await expect.poll(statuses).toEqual(['running'])
  await call('PATCH', routine, { prompt: 'follow-up second' })
  await pane.getByRole('button', { name: 'More for Follow brief' }).first().click()
  await page.getByRole('menuitem', { name: 'Run now' }).click()
  await expect(running.first()).toBeVisible()

  await expect.poll(statuses, { timeout: 30_000 }).toEqual(['running', 'ok']) // the click's run waited for the first one
  await expect(running.first()).toBeVisible()
  await call('PATCH', routine, { prompt: 'follow-up third' })
  await call('POST', `${routine}/run`) // queued: it starts the moment the click's run ends, before the window looks again

  const toast = page.locator('[data-sileo-toast]').filter({ hasText: 'Follow brief ran' })
  await expect(toast).toBeVisible({ timeout: 30_000 })
  await expect(toast).toContainText('Clicked result')
  await expect(running).toHaveCount(0)
  await expect.poll(statuses, { timeout: 30_000 }).toEqual(['ok', 'ok', 'ok'])
})
