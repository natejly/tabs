import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, deleteBotsItCreates } from '../fixtures'

/** /clear clears the screen, not the transcript: only the newest Start fresh divider onward shows, "Show earlier messages" reveals the rest, a reload hides it again. */
const here = dirname(fileURLToPath(import.meta.url))
const SHOTS = join(here, '../../../../../qa-shots/clear-screen')
deleteBotsItCreates()

test('/clear hides earlier messages behind a row; reload hides them again', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json() as Promise<any>
  }
  const shot = async (name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) }
  const bot = await call('POST', '/api/agents', { name: 'Clearly' })
  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Clearly', exact: true }).click()
  const main = page.locator('.cs-chat')
  await expect(main).toBeVisible()
  const composer = main.getByRole('textbox', { name: 'Message' })
  const idle = () => expect.poll(async () => (((await call('GET', '/api/agents')) as any[]).find((a) => a.id === bot.id)).status, { timeout: 20_000 }).toBe('idle')

  await composer.fill('old topic: zebras'); await composer.press('Enter')
  await expect(main.getByText('old topic: zebras', { exact: true })).toBeVisible()
  await idle()
  await expect(main.getByTestId('show-earlier')).toHaveCount(0)

  await composer.fill('/clear'); await composer.press('Enter')
  await expect(main.locator('[data-testid="fresh-divider"]')).toContainText('Earlier messages are hidden; show them any time')
  await expect(main.getByText('old topic: zebras', { exact: true })).toHaveCount(0)
  const row = main.getByRole('button', { name: 'Show earlier messages' })
  await expect(row).toBeVisible()
  await shot('cleared')

  await composer.fill('new topic: owls'); await composer.press('Enter')
  await expect(main.getByText('new topic: owls', { exact: true })).toBeVisible()
  await idle()

  await row.click()
  await expect(main.getByText('old topic: zebras', { exact: true })).toBeVisible()
  await expect(main.getByText('new topic: owls', { exact: true })).toBeVisible()
  await expect(row).toHaveCount(0)
  await shot('revealed')

  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Clearly', exact: true }).click()
  await expect(main.getByText('new topic: owls', { exact: true })).toBeVisible()
  await expect(main.getByText('old topic: zebras', { exact: true })).toHaveCount(0)
  await expect(main.getByRole('button', { name: 'Show earlier messages' })).toBeVisible()
})
