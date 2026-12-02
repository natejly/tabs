import { expect, test } from '../fixtures'
import { openNewTab } from '../stage'

process.env.BOATHOUSE_NO_FOCUS = '1'

// ⌘I's New tab shows only the active Bot's things: Bot A's file, never Bot B's.
test('New tab shows only the active Bot\'s files (empty and typed)', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const a = await call('POST', '/api/agents', { name: 'Alpha' })
  const b = await call('POST', '/api/agents', { name: 'Bravo' })
  await call('POST', '/api/files', { agentId: a.id, name: 'alpha-only.md', text: 'a' })
  await call('POST', '/api/files', { agentId: b.id, name: 'bravo-only.md', text: 'b' })
  await boot()
  await page.locator(`.rail-bot[data-id="${a.id}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  const nt = page.getByTestId('newtab')
  await expect(nt.getByText('alpha-only', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(nt.getByText('bravo-only')).toHaveCount(0)
  await nt.getByRole('combobox').fill('only')
  await expect(nt.getByRole('option', { name: /alpha-only/ })).toBeVisible()
  await expect(nt.getByRole('option', { name: /bravo-only/ })).toHaveCount(0)
})
