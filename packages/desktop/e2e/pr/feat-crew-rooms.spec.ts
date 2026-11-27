import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

const SHOTS = '/Users/natejly/Desktop/personal-agent/wt-crew-rooms/shots-crew-rooms'
type Env = { url: string; token: string }
const call = async (e: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(e.url + path, { method, headers: { authorization: `Bearer ${e.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}
const bots = async (e: Env, ...names: string[]) => {
  const agents = (await call(e, 'GET', '/api/agents')) as { id: string; name: string }[]
  return names.map((n) => agents.find((a) => a.name === n)!)
}

test.afterEach(async ({ env }) => {
  const e = env as unknown as Env
  const { crews } = await call(e, 'GET', '/api/crews')
  for (const c of crews.filter((x: { name: string }) => x.name === 'Rowers')) await call(e, 'DELETE', `/api/crews/${c.id}`)
})

test('a crew room is the Bot chat with several speakers and no options UI', async ({ page, env, theme }) => {
  const e = env as unknown as Env
  const [a, b] = await bots(e, 'Bot 01', 'Bot 02')
  const crew = await call(e, 'POST', '/api/crews', { name: 'Rowers', memberIds: [a!.id, b!.id] })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail').locator(`[data-id="${crew.id}"]`).first().click()
  const room = page.getByRole('region', { name: 'Crew Rowers' })
  await expect(room).toBeVisible()
  // the header is the DM's: name, member faces, count
  const pill = page.getByTestId('chat-identity') // the pill moved into the top rail (#920)
  await expect(pill).toContainText('Rowers')
  await expect(pill).toContainText('2 Bots')
  await expect(room.locator('.composer textarea')).toHaveAttribute('placeholder', /^Message Rowers…$/)

  await room.locator('.composer textarea').fill('hello room')
  await room.locator('.composer textarea').press('Enter')
  // two different Bots speak, each under its own face and name
  await expect(async () => {
    const names = await room.locator('.sender-run.first .sender-name').allTextContents()
    expect(new Set(names).size).toBeGreaterThanOrEqual(2)
  }).toPass({ timeout: 45_000 })
  await expect(room.locator('.sender-name').filter({ hasText: 'Bot 01' }).first()).toBeVisible()
  await expect(room.locator('.sender-name').filter({ hasText: 'Bot 02' }).first()).toBeVisible()
  await expect(room.locator('.sender-run .sender-avatar > *').first()).toBeVisible()

  // none of the old options exist
  for (const gone of ['.floor-strip', '.floor-bar', '.floor-chip', '.floor-next', '.crew-style', '.crew-tabs', '.crew-head']) await expect(page.locator(gone)).toHaveCount(0)
  await expect(page.getByText(/Ask everyone|Let them discuss|One voice|Speaking style|Next up|Thread$/)).toHaveCount(0)
  await expect(page.getByRole('tab', { name: /Thread|Activity|Mission/ })).toHaveCount(0)
  await expect(page.getByRole('combobox')).toHaveCount(0)
  await expect(room.getByText(/ · /).filter({ hasText: /Acknowledge|→/ })).toHaveCount(0)

  // the one place for members, rename and delete: the header
  await pill.click({ button: 'right' }) // the name opens Details; the menu is the right-click
  await page.getByRole('menuitem', { name: 'Crew settings' }).click()
  const dlg = page.getByRole('dialog', { name: 'Crew settings' })
  await expect(dlg).toBeVisible()
  await expect(dlg.getByText('Members')).toBeVisible()
  await expect(dlg.getByText(/Lead Bot|Speaking style|Takes part/)).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: 'Delete crew' })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${SHOTS}/crew-room-${theme}.png` })
})

test('a crew member keeps its own rail row and its own DM opens', async ({ page, env }) => {
  const e = env as unknown as Env
  const [a, b] = await bots(e, 'Bot 01', 'Bot 02')
  const crew = await call(e, 'POST', '/api/crews', { name: 'Rowers', memberIds: [a!.id, b!.id] })
  await page.reload()
  await page.locator('.rail').waitFor()
  const rail = page.locator('.rail')
  await expect(rail.locator(`[data-id="${crew.id}"]`).first()).toBeVisible()
  // the member is not folded into the crew: it still has its own tile or row
  await expect(rail.locator(`[data-id="${a!.id}"]`).first()).toBeVisible()
  await expect(rail.locator(`[data-id="${b!.id}"]`).first()).toBeVisible()
  await rail.locator(`[data-id="${a!.id}"]`).first().click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 01' })).toBeVisible()
  await expect(page.locator('.composer textarea')).toHaveAttribute('placeholder', /^Message Bot 01…$/)
})
