import { expect, test } from './fixtures'

test('files: open a text file, edit and save, and the text survives a reload', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const agents = await call('GET', '/api/agents') as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')
  if (!bot) throw new Error('Bot 01 missing')

  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.txt', exact: true }).click()
  await expect(page.locator('.viewer-title').getByText('notes.txt')).toBeVisible()
  await page.locator('.fullview').getByRole('button', { name: 'Source', exact: true }).click()
  const editor = page.getByLabel('Edit notes.txt')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.type('ZEBRA-MARKER')
  await expect(page.locator('.file-editor').getByRole('status')).toHaveText('Unsaved')
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.file-editor').getByRole('status')).toContainText('Saved')

  await boot()
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const again = page.getByRole('navigation', { name: 'All files' })
  await again.getByRole('button', { name: 'Bot 01' }).click()
  await again.getByRole('button', { name: 'notes.txt', exact: true }).click()
  await expect(page.getByText('ZEBRA-MARKER')).toBeVisible()

  const file = (await call('GET', `/api/files?agentId=${bot.id}`) as { id: string; name: string }[]).find((f) => f.name === 'notes.txt')
  if (!file) throw new Error('notes.txt missing')
  const body = await call('GET', `/api/files/${file.id}`)
  expect(body.text).toContain('ZEBRA-MARKER')
})

test('files: a newer server version offers keep mine, take the bot\'s, and a diff', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const agents = await call('GET', '/api/agents') as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')!
  const file = (await call('GET', `/api/files?agentId=${bot.id}`) as { id: string; name: string; version: number }[]).find((f) => f.name === 'notes.txt')!

  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.txt', exact: true }).click()
  await page.locator('.fullview').getByRole('button', { name: 'Source', exact: true }).click()
  const editor = page.getByLabel('Edit notes.txt')
  await editor.click()
  await page.keyboard.type('Q')
  const cur = await call('GET', `/api/files/${file.id}`)
  await call('PUT', `/api/files/${file.id}`, { baseVersion: cur.version, text: `${cur.text}\nFROM-BOT` })
  await expect(page.getByRole('button', { name: "Reload" })).toBeVisible({ timeout: 8_000 })
  await expect(page.getByRole('button', { name: 'Keep mine' })).toBeVisible()
  await expect(page.getByLabel('Their version compared with yours')).toBeVisible()
  await page.getByRole('button', { name: "Reload" }).click()
  await expect(editor).toContainText('FROM-BOT')
})
