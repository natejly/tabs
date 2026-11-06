import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// Files polish pack: never auto-open created files, card actions overlay, Enter during upload, Go to Files, empty states.
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const script = (env: Env, entries: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...entries, ...JSON.parse(before) }, null, 2))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
let n = 0
const newBot = async (env: Env, tag: string) => { const name = `U6 ${tag} ${n++}`; const a = await call(env, 'POST', '/api/agents', { name }); return { name, id: a.id as string } }
async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}
const say = async (page: Page, text: string) => { const box = page.locator('.composer textarea'); await box.fill(text); await box.press('Enter') }
const SURFACES = ['.right-pane', '.side-panel', '.fullview']
const none = async (page: Page) => { for (const s of SURFACES) await expect(page.locator(s), `${s} must not auto-open`).toHaveCount(0) }
const approveIfAsked = async (page: Page) => {
  const ok = page.locator('button[title^="Approve"]').first()
  if (await ok.waitFor({ timeout: 4000 }).then(() => true, () => false)) await ok.click()
}
const fileCard = (page: Page) => page.locator('.transcript .doc-card:not(.gone)').first()

/** Makes a Bot and has it create a file with the scripted model; returns once the card is shown. */
async function createdFile(page: Page, env: Env, boot: () => Promise<void>, tag: string) {
  const bot = await newBot(env, tag)
  script(env, { [`u6-${tag}`]: { match: `u6 ${tag} go`, tool: 'file_create', input: { path: `u6-${tag}.md`, text: `# ${tag}\nhello` } } })
  await boot(); await openBot(page, bot.name)
  await say(page, `u6 ${tag} go`)
  await approveIfAsked(page)
  await expect(fileCard(page)).toBeVisible({ timeout: 30_000 })
  return bot
}

for (const kind of ['file_create', 'file_edit', 'canvas_create'] as const) {
  test(`lock: ${kind} never auto-opens the right pane, side viewer or fullscreen`, async ({ page, env, boot }) => {
    const bot = await newBot(env, kind)
    const prompt = `u6 ${kind} go`
    let input: Record<string, unknown>
    if (kind === 'file_create') input = { path: 'lock.md', text: 'hello' }
    else if (kind === 'file_edit') {
      await call(env, 'POST', '/api/files', { agentId: bot.id, name: 'lock.md', text: 'old text here' })
      input = { path: 'lock.md', baseVersion: 1, ops: [{ op: 'str_replace', old: 'old', new: 'new' }] }
    } else input = { title: 'Lock canvas', tsx: "export default function Canvas() { return <div>lock canvas</div> }" }
    script(env, { [`u6-lock-${kind}`]: { match: prompt, tool: kind, input } })
    await boot(); await openBot(page, bot.name)
    await none(page)
    await say(page, prompt)
    await approveIfAsked(page)
    const card = kind === 'canvas_create' ? page.locator('.transcript iframe').first() : fileCard(page)
    await expect(card).toBeVisible({ timeout: 30_000 })
    await none(page)
    await page.waitForTimeout(1500) // soak: toHaveCount(0) returns at once, a delayed auto-open must not slip past
    await none(page)
  })
}

test('path back: card opens a viewer; Fullscreen, Back, Back to Files shows the list', async ({ page, env, boot }) => {
  await createdFile(page, env, boot, 'path')
  await fileCard(page).getByRole('button', { name: /^Open / }).click()
  await expect(page.locator('.right-pane, .side-panel').first()).toBeVisible()
  await page.getByRole('button', { name: 'Fullscreen' }).click()
  await expect(page.locator('.fullview')).toBeVisible()
  await page.locator('.fullview').getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.fullview')).toHaveCount(0)
  await page.getByRole('button', { name: 'Back to Files' }).click()
  await expect(page.locator('.right-pane').getByRole('heading', { name: 'Files' })).toBeVisible()
})

test('card actions overlay the thumbnail: no reserved band, no shift on hover, focus reveals, touch is in flow', async ({ page, env, boot }) => {
  await createdFile(page, env, boot, 'band')
  const card = fileCard(page)
  const bar = card.locator('.doc-card-actions')
  const h = async () => (await card.boundingBox())!.height
  const openH = async () => (await card.locator('.doc-card-open').boundingBox())!.height
  const op = () => bar.evaluate((e) => getComputedStyle(e).opacity)
  await page.mouse.move(0, 0)
  await expect.poll(op).toBe('0')
  expect(await h()).toBeCloseTo((await openH()) + 2, 0) // the card's two 1px borders, nothing reserved for the bar
  const rest = await h()
  mkdirSync('/tmp/bh-u6-shots', { recursive: true })
  await card.screenshot({ path: '/tmp/bh-u6-shots/card-rest.png' })
  await card.hover()
  await expect.poll(op).toBe('1')
  expect(await h()).toBe(rest)
  await card.screenshot({ path: '/tmp/bh-u6-shots/card-hover.png' })
  await page.mouse.move(0, 0)
  await expect.poll(op).toBe('0')
  await bar.getByRole('button').first().focus()
  await expect.poll(op).toBe('1')
  expect(await h()).toBe(rest)
  await page.locator('.composer textarea').focus()
  await expect.poll(op).toBe('0')

  // touch: always visible and in flow, so the card is taller by the bar and nothing is covered
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' }] }).catch(() => {})
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }) // what actually flips (hover: none) and (pointer: coarse) in Chromium
  try {
    await expect.poll(() => bar.evaluate((e) => getComputedStyle(e).position)).toBe('static')
    await expect.poll(op).toBe('1')
    expect(await h()).toBeGreaterThan(rest)
  } finally { await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }); await cdp.send('Emulation.setEmulatedMedia', { features: [] }); await cdp.detach() }
  await expect.poll(() => bar.evaluate((e) => getComputedStyle(e).position)).toBe('absolute')

  // empty bar space still opens the card
  await card.hover()
  const sp = (await bar.locator('.spacer').boundingBox())!
  await page.mouse.click(sp.x + sp.width / 2, sp.y + sp.height / 2)
  await expect(page.locator('.right-pane, .side-panel').first()).toBeVisible()
})

test('Enter while an upload runs says so, keeps the draft, and never auto-sends', async ({ page, env, boot }) => {
  const bot = await newBot(env, 'upload')
  // the sent message's card asks for a thumbnail a .md attachment never has (404 in the console, unrelated here): stub it
  await page.route('**/api/thumb/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await boot(); await openBot(page, bot.name)
  let release!: () => void
  const held = new Promise<void>((r) => { release = r })
  await page.route('**/api/attachments', async (route) => { if (route.request().method() !== 'POST') return route.continue(); await held; await route.continue() })
  const box = page.locator('.composer textarea')
  const toast = page.locator('.composer .toast, .toast-region .toast').filter({ hasText: 'Still uploading. Press Enter when it finishes' })
  const users = page.locator('.transcript .bubble.user')
  await page.locator('.composer input[type="file"]').setInputFiles({ name: 'slow.md', mimeType: 'text/markdown', buffer: Buffer.from('# slow') })
  await expect(page.locator('.attachment.doc[aria-busy="true"]')).toBeVisible()
  // file-only draft: previously dropped silently
  await box.focus(); await box.press('Enter')
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCount(0, { timeout: 5000 }) // it clears itself
  await box.fill('see attached')
  await box.press('Enter')
  await expect(toast).toBeVisible()
  await expect(box).toHaveValue('see attached')
  await expect(users).toHaveCount(0)
  release()
  await expect(page.locator('.attachment.doc[aria-busy="false"]')).toBeVisible()
  await page.waitForTimeout(1000)
  await expect(users).toHaveCount(0)
  await expect(box).toHaveValue('see attached')
  await box.press('Enter')
  await expect(users.filter({ hasText: 'see attached' })).toHaveCount(1, { timeout: 15_000 })
})

test('palette: Go to Files by "files" or "library"', async ({ page }) => {
  await page.route('**/api/thumb/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG })) // canvases made by the lock tests above have no thumbnail yet: that 404 is not what this test is about
  const input = page.locator('.palette input')
  const row = page.locator('.palette-list li[role=option]')
  await page.keyboard.press('ControlOrMeta+k')
  await input.fill('files')
  await expect(row.filter({ hasText: 'Go to Files' })).toBeVisible()
  const order = await row.locator('.truncate').allInnerTexts()
  console.log('u6 palette rows for "files":', JSON.stringify(order), 'selected:', await page.locator('.palette-list li[aria-selected=true]').innerText())
  await row.filter({ hasText: 'Go to Files' }).click()
  await expect(page.locator('.files-page')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await input.fill('library')
  await expect(row.filter({ hasText: 'Go to Files' })).toBeVisible()
  await row.filter({ hasText: 'Go to Files' }).click()
  await expect(page.locator('.files-page')).toBeVisible()
})

test('empty states: a Bot with no files says No files yet in its panel and on the Files page', async ({ page, env, boot }) => {
  const bot = await newBot(env, 'empty')
  await boot(); await openBot(page, bot.name)
  await page.keyboard.press('ControlOrMeta+i') // toggles the Bot panel
  const pane = page.locator('.right-pane')
  await pane.getByRole('tab', { name: 'Library' }).click()
  await expect(pane.locator('section', { has: page.getByRole('heading', { name: 'Files' }) }).getByText('No files yet')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('files')
  await page.locator('.palette-list li[role=option]', { hasText: 'Go to Files' }).click()
  await expect(page.locator('.files-page')).toBeVisible()
  await page.locator('.files-page .ftree-main', { hasText: bot.name }).click()
  await expect(page.locator('.files-page .ftree-item', { hasText: bot.name }).getByText('No files yet')).toBeVisible()
})
