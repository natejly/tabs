import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/library-fix-shots'
mkdirSync(SHOTS, { recursive: true })
const BOT = 'Bot 01'
type Env = { url: string; token: string }
async function api(env: Env, method: string, path: string, body?: unknown) {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const botId = async (env: Env) => ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === BOT)!.id

async function openLibrary(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('navigation', { name: 'Library' }).locator('.lib-row', { has: page.locator('span.truncate', { hasText: new RegExp(`^${BOT}$`) }) }).click()
}

test('Library: New note opens an editable markdown file; New folder shows an empty folder; the + menu offers all three', async ({ page, env }, info) => {
  const id = await botId(env)
  await openLibrary(page)
  const main = page.getByRole('main', { name: 'Library' })
  await expect(main.getByRole('button', { name: 'New note' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'New folder' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'Upload' })).toBeVisible()

  // the rail "+" is a menu with the same three
  await page.getByRole('button', { name: `Add to ${BOT}'s library` }).click()
  await expect(page.getByRole('menuitem')).toHaveText(['New note', 'New folder', 'Upload'])
  await page.keyboard.press('Escape')

  // New folder: an empty folder has no file, so it gets its own tile
  await main.getByRole('button', { name: 'New folder' }).click()
  await page.getByRole('textbox', { name: 'New folder name' }).fill('ideas')
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click()
  const empties = main.getByRole('list', { name: 'Empty folders' })
  await expect(empties).toContainText('ideas')
  await expect(empties).toContainText('Empty folder')
  await page.screenshot({ path: `${SHOTS}/after-${info.project.name}-library-folder.png` })

  // New note: created on the server, opened in the viewer
  await main.getByRole('button', { name: 'New note' }).click()
  await expect(async () => {
    const tree = await api(env, 'GET', `/api/files/tree?agentId=${id}`)
    expect(tree.files.map((f: { path?: string; name: string }) => f.path ?? f.name)).toContain('Untitled note.md')
  }).toPass()
  await expect(page.locator('.viewer .viewer-title, .viewer-head').first()).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/after-${info.project.name}-library-note.png` })
  // a second one does not collide (opening the first moved us to the chat)
  await openLibrary(page)
  await page.getByRole('main', { name: 'Library' }).getByRole('button', { name: 'New note' }).click()
  await expect(async () => {
    const tree = await api(env, 'GET', `/api/files/tree?agentId=${id}`)
    expect(tree.files.map((f: { path?: string; name: string }) => f.path ?? f.name)).toContain('Untitled note 2.md')
  }).toPass()
  // remove the empty folder again
  await api(env, 'DELETE', `/api/files/folder?agentId=${id}&path=ideas`)
})

test('markdown viewer is not a white sheet in dark mode', async ({ page, env, theme }, info) => {
  const id = await botId(env)
  const f = await api(env, 'POST', '/api/files', { agentId: id, path: 'paper-check.md', text: '# Notes\n\nSome **bold** text.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [ ] todo\n' })
  await openLibrary(page)
  await page.getByRole('main', { name: 'Library' }).locator('.lib-card', { hasText: 'paper-check' }).first().dblclick()
  const doc = page.locator('.viewer-doc').first()
  await expect(doc).toBeVisible()
  const bg = await doc.evaluate((e) => getComputedStyle(e).backgroundColor)
  const lum = (c: string) => { const m = c.match(/\d+/g)!.map(Number); return (m[0]! + m[1]! + m[2]!) / 3 }
  if (theme === 'dark') expect(lum(bg), bg).toBeLessThan(80)
  await page.screenshot({ path: `${SHOTS}/after-${info.project.name}-md-viewer.png` })
  await api(env, 'DELETE', `/api/files/${f.id}`)
})

test('memory: long text clamps with Show more, dates are local, and a memory can be added', async ({ page, env }, info) => {
  const id = await botId(env)
  const long = 'x'.repeat(240)
  await api(env, 'POST', '/api/memories', { agentId: id, text: long })
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  await page.locator('.rail-rows .rail-row', { has: page.locator('b', { hasText: /^Bot 01$/ }) }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('tab', { name: 'Memory' }).click()
  const row = dlg.locator('.memory-row', { hasText: 'xxxxxxxx' }).first()
  await expect(row).toBeVisible()
  const clamp = row.locator('.memory-clamp')
  await expect(clamp).toHaveCount(1)
  const box = await row.boundingBox()
  const text = await clamp.boundingBox()
  const edit = await row.getByRole('button', { name: /^Edit / }).boundingBox()
  expect(text!.x + text!.width, 'text must end before the Edit button').toBeLessThanOrEqual(edit!.x + 1)
  expect(box!.height).toBeLessThan(160)
  await page.screenshot({ path: `${SHOTS}/after-${info.project.name}-memory-clamped.png` })
  await row.getByRole('button', { name: 'Show more' }).click()
  await expect(row.locator('.memory-clamp')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/after-${info.project.name}-memory-expanded.png` })

  // local day, not UTC
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })
  await expect(row).toContainText(today)

  // add a memory
  await dlg.getByRole('textbox', { name: 'Add a memory' }).fill('Prefers oat milk')
  await dlg.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dlg.locator('.memory-row', { hasText: 'Prefers oat milk' })).toBeVisible()
})

test('crew settings: Members and Add Bot come first, and the empty crew chat has crew starters', async ({ page, env }, info) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  const ids = ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).filter((a) => /^Bot 0[1-3]$/.test(a.name)).map((a) => a.id)
  const crew = await api(env, 'POST', '/api/crews', { name: 'Rowers R3', memberIds: ids.slice(0, 2) })
  try {
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator('.rail').locator(`[data-id="${crew.id}"]`).first().click()
    await expect(page.getByTestId('starter-cards')).toContainText('Whole crew')
    await expect(page.getByTestId('starter-cards')).not.toContainText('cheaper flight')
    await page.getByTestId('chat-identity').click()
    await page.getByRole('menuitem', { name: /Crew settings/ }).click()
    const dlg = page.getByRole('dialog', { name: 'Crew settings' })
    await expect(dlg).toBeVisible()
    const members = dlg.getByRole('group', { name: 'Members' })
    const files = dlg.getByRole('group', { name: 'Files' })
    const m = await members.boundingBox(), f = await files.boundingBox()
    expect(m!.y).toBeLessThan(f!.y)
    await expect(dlg.getByRole('combobox', { name: 'Add Bot' })).toBeInViewport()
    await page.screenshot({ path: `${SHOTS}/after-${info.project.name}-crew-settings.png` })
  } finally {
    await api(env, 'DELETE', `/api/crews/${crew.id}`).catch(() => {})
  }
})
