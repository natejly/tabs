import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown, retry = true): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).catch((e) => { if (retry) return null; throw e }) // one retry on ECONNRESET
  if (!r) return call(env, method, path, body, false)
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

async function openMemory(page: any, env: Env, text: string) {
  const agents = (await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]
  await call(env, 'POST', '/api/memories', { agentId: agents.find((a) => a.name === 'Bot 01')!.id, text })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await openSettingsPage(page, 'Memory')
  await page.locator('.settings-page').getByLabel('Bot', { exact: true }).selectOption({ label: 'Bot 01' })
  await expect(page.getByText(text)).toBeVisible()
}

test('delete memory: styled dialog, Cancel keeps, Esc keeps, Delete removes', async ({ page, env }) => {
  await openMemory(page, env, 'likes tea')
  const del = page.getByRole('button', { name: 'Delete likes tea' })
  const dlg = page.getByRole('dialog')

  await del.click()
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.getByText('likes tea')).toBeVisible()

  await del.click()
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await expect(page.getByText('likes tea')).toBeVisible()

  await del.click()
  await expect(dlg.getByRole('button', { name: 'Delete', exact: true })).toBeFocused()
  await dlg.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('likes tea')).toHaveCount(0)
})

test('Usage: no Budget section, Limits present, hard-stop switch autosaves', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await openSettingsPage(page, 'Usage') // a section of Bots & Models; the caps are its Spending caps
  const s = page.locator('.settings-page')
  await expect(s.getByRole('heading', { name: 'Spending caps' })).toBeVisible()
  await expect(s.getByRole('heading', { name: 'Budget', exact: true })).toHaveCount(0)

  const before = ((await call(env, 'GET', '/api/settings')) as any).budget.hardStop as boolean
  await s.getByRole('switch', { name: 'Stop calls at the limit' }).click()
  await expect.poll(async () => ((await call(env, 'GET', '/api/settings')) as any).budget.hardStop).toBe(!before)
})
