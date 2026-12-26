import { expect, test } from './fixtures'
import { openLibraryFile } from './library'

test('files: open a text file, edit and save, and the text survives a reload', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const agents = await call('GET', '/api/agents') as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')
  if (!bot) throw new Error('Bot 01 missing')

  const pane = await openLibraryFile(page, 'Bot 01', 'notes.txt')
  await pane.getByRole('radio', { name: 'Edit' }).click()
  const editor = page.getByLabel('Edit notes.txt')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.type('ZEBRA-MARKER')
  await expect(pane.getByRole('status').filter({ hasText: /Unsaved|Saved|Saving/ })).toHaveText('Unsaved')
  await page.keyboard.press('Meta+s')
  await expect(pane.getByRole('status').filter({ hasText: /Unsaved|Saved|Saving/ })).toContainText('Saved')

  await boot()
  await openLibraryFile(page, 'Bot 01', 'notes.txt')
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

  const pane = await openLibraryFile(page, 'Bot 01', 'notes.txt')
  await pane.getByRole('radio', { name: 'Edit' }).click()
  const editor = page.getByLabel('Edit notes.txt')
  await editor.click()
  await page.keyboard.type('Q')
  const cur = await call('GET', `/api/files/${file.id}`)
  await call('PUT', `/api/files/${file.id}`, { baseVersion: cur.version, text: `${cur.text}\nFROM-BOT` })
  // The review editor (file review PRs, after the 3b64f72a baseline) words the merge choice "Take the Bot's" and names the diff "The Bot's version compared with yours".
  await expect(page.getByRole('button', { name: "Take the Bot's" })).toBeVisible({ timeout: 8_000 })
  await expect(page.getByRole('button', { name: 'Keep mine' })).toBeVisible()
  await expect(page.getByLabel("The Bot's version compared with yours")).toBeVisible()
  await page.getByRole('button', { name: "Take the Bot's" }).click()
  await expect(editor).toContainText('FROM-BOT')
})
