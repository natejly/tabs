import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

type Env = { url: string; token: string }
const api = async (env: Env, path: string) => {
  const r = await fetch(env.url + path, { headers: { authorization: `Bearer ${env.token}` } })
  if (!r.ok) throw new Error(`GET ${path}: ${r.status}`)
  return r.json() as Promise<any>
}
const CHORD = process.platform === 'darwin' ? 'Meta+Shift+m' : 'Control+Shift+m'

const confirmSkip = (page: import('@playwright/test').Page) => page.getByRole('dialog', { name: 'Skip permissions?' }).getByRole('button', { name: 'Turn on' }).click()

test.beforeEach(async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
})

const flags = async (env: Env) => { const a = ((await api(env, '/api/agents')) as any[]).find((x) => x.name === 'Bot 01'); return [!!a.planMode, !!a.skipPermissions, !!a.autoMode] }

test('Shift+Tab in the composer cycles Auto -> Plan -> Skip (asks first) -> Normal -> Auto', async ({ page, env }) => {
  const box = page.locator('.composer textarea')
  const label = page.locator('.composer-meta .mode-label')
  await box.click()
  await expect(label).toHaveText('Auto') // new chats start in Auto
  expect(await flags(env)).toEqual([false, false, true])
  await box.press('Shift+Tab')
  await expect(label).toHaveText('Plan')
  await expect(box).toBeFocused()
  expect(await flags(env)).toEqual([true, false, false])
  await box.press('Shift+Tab')
  await confirmSkip(page)
  await expect(label).toHaveText('Skip permissions')
  await expect(box).toBeFocused()
  expect(await flags(env)).toEqual([false, true, false])
  await box.press('Shift+Tab')
  await expect(label).toHaveText('Ask')
  expect(await flags(env)).toEqual([false, false, false])
  await box.press('Shift+Tab')
  await expect(label).toHaveText('Auto')
  expect(await flags(env)).toEqual([false, false, true])
})

test('Shift+Tab outside the composer still moves focus backwards', async ({ page, env }) => {
  const attach = page.getByRole('button', { name: 'Attach files' })
  await attach.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(attach).not.toBeFocused()
  await expect(page.locator('.composer-meta .mode-label')).toHaveText('Auto') // unchanged
  expect(await flags(env)).toEqual([false, false, true])
})

test('Mod+Shift+M also cycles; composer border never changes color', async ({ page, env }) => {
  const box = page.locator('.composer textarea')
  const composer = page.locator('.composer').first()
  const border = () => composer.evaluate((e) => getComputedStyle(e).borderTopColor)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  const idle = await border()
  await box.click()
  expect(await border()).toBe(idle) // focused
  await box.press(CHORD)
  await expect(page.locator('.composer-meta .mode-label')).toHaveText('Plan')
  expect(await border()).toBe(idle) // plan
  await box.press(CHORD)
  await confirmSkip(page)
  await expect(page.locator('.composer-meta .mode-label')).toHaveText('Skip permissions')
  expect(await border()).toBe(idle) // skip
  await box.press(CHORD)
  await expect(page.locator('.composer-meta .mode-label')).toHaveText('Ask')
  expect(await flags(env)).toEqual([false, false, false])
})

test('Bot title never has transcript text under it once the chat scrolls', async ({ page }) => {
  // A Bot's own chat has no .chat-head: the floating .chat-id title sits over the transcript.
  const box = page.locator('.composer textarea')
  const long = 'scroll filler '.repeat(40)
  for (let i = 0; i < 8; i++) { await box.fill(`${i} ${long}`); await box.press('Enter') }
  const tr = page.locator('.transcript').first()
  await expect.poll(() => tr.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(300)
  await tr.evaluate((e) => { e.scrollTop = e.scrollHeight / 2 })
  const id = page.locator('.chat-id')
  const bg = await id.evaluate((e) => getComputedStyle(e).backgroundColor)
  expect(bg).not.toBe('rgba(0, 0, 0, 0)')
  const r = (await id.boundingBox())!
  // pointer-events:none hides the title from hit tests: enable it to see what paints on top at each point.
  await id.evaluate((e) => { (e as HTMLElement).style.pointerEvents = 'auto' })
  for (const [fx, fy] of [[0.1, 0.5], [0.5, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9]]) {
    const onTop = await page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.chat-id'), [r.x + r.width * fx!, r.y + r.height * fy!])
    expect(onTop, `title paints on top at ${fx},${fy}`).toBe(true)
  }
})

test('done widget body keeps full opacity; reactions carry no robot mark', async ({ page }) => {
  // Inject markup using the shipped classes so the real stylesheet is what is measured.
  await page.evaluate(() => {
    const d = document.createElement('div')
    d.className = 'wg done'; d.id = 'qa-wg'
    d.innerHTML = '<div class="wg-body"><span class="wg-title">Done</span></div>'
    document.body.appendChild(d)
  })
  expect(await page.locator('#qa-wg > .wg-body').evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  await expect(page.locator('.reaction-pill.bot', { hasText: '🤖' })).toHaveCount(0)
  expect(await page.locator('.reaction-mark').count()).toBe(0)
})

// Seeded like qa-1028.spec.ts: scripted tool call + every tool set to needs-approval.
test('approval card: friendly title, no raw tool id, scoped buttons', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  }
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ qa: { match: 'fixdesign write', tool: 'box_write_file', input: { path: 'fd.txt', content: 'hi' } }, ...JSON.parse(before) }, null, 2))
  const s = await call('GET', '/api/settings')
  try {
    await call('PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
    const box = page.locator('.composer textarea')
    await box.fill('fixdesign write'); await box.press('Enter')
    const card = page.locator('.approval.pending')
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expect(card).toContainText('Write a file')
    await expect(card).not.toContainText('box_write_file')
    await expect(card.getByRole('button', { name: 'Always allow' })).toBeHidden() // under ⋯ until opened
    await card.locator('.approval-more > summary').click()
    await expect(card.getByRole('button', { name: 'Always allow' })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Allow for this chat' })).toBeVisible()
    await card.getByRole('button', { name: /^Not now/ }).click()
  } finally {
    writeFileSync(env.fakeScript, before)
    await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride })
  }
})

test('canvas frames get the app theme: --bh-bg set, background not white in dark, follows the light theme', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  }
  const bot = ((await call('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
  await call('POST', '/api/files', { agentId: bot, name: 'th.html', text: '<p>themed</p>' })
  await call('POST', '/api/files', { agentId: bot, name: 'thhost.md', text: '![[th.html]]' })
  const before = await call('GET', '/api/settings')
  try {
    await page.getByRole('button', { name: 'Files', exact: true }).click()
    const tree = page.getByRole('navigation', { name: 'All files' })
    const f = tree.getByRole('button', { name: 'thhost.md', exact: true })
    if (!(await f.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
    await f.click()
    const fr = page.frameLocator('.resizable-embed iframe').first()
    const bh = () => fr.locator('html').evaluate((e) => getComputedStyle(e).getPropertyValue('--bh-bg').trim())
    const setTheme = async (name: RegExp) => {
      await page.keyboard.press('ControlOrMeta+,') // the open doc covers the Settings button
      await openSettingsPage(page, 'Appearance')
      await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name }).click()
      await page.keyboard.press('ControlOrMeta+Shift+e')
      if (!(await page.locator('.resizable-embed iframe').first().isVisible())) {
        if (!(await f.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
        await f.click()
      }
    }
    await setTheme(/^Dark/)
    await expect.poll(bh).not.toBe('')
    const dark = await bh()
    const frameBg = await page.locator('.resizable-embed iframe').first().evaluate((e) => getComputedStyle(e).backgroundColor)
    expect(frameBg).not.toBe('rgb(255, 255, 255)')
    await setTheme(/^Light/)
    await expect.poll(bh).not.toBe(dark)
  } finally { await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), theme: before.theme }) }
})
