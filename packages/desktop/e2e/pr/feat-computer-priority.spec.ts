import type { Page } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Settings > Serving > Computers for coding, against the real server. Only the list of computers is stubbed: a second one cannot be paired here.
// Which computer a start then lands on is place.test.ts on the server.
const call = async (env: { url: string; token: string }, method: string, body?: unknown) => (await fetch(`${env.url}/api/claude-code/placement`, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>
const pick = async (page: Page, label: string, option: string) => { await page.getByRole('combobox', { name: label, exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click() }

test('rank computers, limit one, add an overnight profile, and it is still so after a reload', async ({ page, env }) => {
  test.setTimeout(90_000)
  const before = (await call(env, 'GET')).placement
  try {
    await stubApi(page, /\/api\/claude-code\/machines$/, () => ({ json: { defaultId: 'local', machines: [
      { id: 'local', label: 'Desk', platform: 'linux', online: true, server: true, canRun: true }, { id: 'lap', label: 'Laptop', platform: 'darwin', online: true, server: false, canRun: true },
    ] } }))
    await page.reload()
    await page.locator('.rail').waitFor()
    await openSettingsPage(page, 'backends')
    const on = page.getByRole('switch', { name: 'Choose a computer for new sessions' })
    await on.scrollIntoViewIfNeeded()
    await expect(page.getByTestId('place-list')).toHaveCount(0)
    await on.click()
    const rows = page.getByTestId('place-row')
    await expect(rows).toHaveText([/Desk/, /Laptop/])
    await page.getByRole('button', { name: 'Move Laptop up' }).click()
    await expect(rows).toHaveText([/Laptop/, /Desk/])
    await pick(page, 'Limit on Laptop', '2 sessions')
    await pick(page, 'Limit on Desk', 'Only when I pick it')
    await expect.poll(async () => (await call(env, 'GET')).placement.profiles[0].computers).toEqual([{ id: 'lap', max: 2 }, { id: 'local', never: true }])

    await page.getByRole('button', { name: 'Add a profile' }).click()
    await pick(page, 'From', '23:00')
    await page.getByRole('button', { name: 'Least busy' }).or(page.getByRole('radio', { name: 'Least busy' })).first().click()
    await expect.poll(async () => { const p = (await call(env, 'GET')).placement.profiles[1]; return [p?.name, p?.pick, p?.hours?.from] }).toEqual(['Overnight', 'spread', '23:00'])
    await page.getByTestId('place-list').scrollIntoViewIfNeeded()
    await page.screenshot({ path: shotPath('computers-for-coding.png') })

    await page.reload()
    await page.locator('.rail').waitFor()
    await openSettingsPage(page, 'backends')
    await expect(page.getByTestId('place-row')).toHaveText([/Laptop/, /Desk/])
    await page.getByRole('combobox', { name: 'Load profile' }).click()
    await expect(page.getByRole('listbox', { name: 'Load profile' }).getByRole('option')).toHaveText(['By time of day', 'Everyday', 'Overnight'])
    await page.keyboard.press('Escape')
  } finally { await call(env, 'PUT', before) }
})
