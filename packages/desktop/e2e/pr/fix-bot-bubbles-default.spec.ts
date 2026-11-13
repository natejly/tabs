import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

const OUT = process.env.BB_SHOTS // optional: where to drop screenshots to look at
if (OUT) mkdirSync(OUT, { recursive: true })
const SAMPLE = '# Bubble heading\n\nA paragraph with a [link](https://example.com) and `inline code`, long enough to wrap onto a second line so the radius and padding read properly.\n\n- first point\n- second point\n\n| name | qty | a very wide column header that forces the table past the bubble edge | another wide header | and one more wide header here |\n|:----:|----:|:--|:--|:--|\n| a | 1 | some long cell text to widen the table further | more text in this cell | yet more text in this cell |\n\n```js\nconst answer = "forty-two" + 42 // a long line of code that must scroll inside the bubble instead of overflowing it ......................\n```\n'

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const resize = (env: Env, w: number, h: number) => env.app.evaluate(({ BrowserWindow }, [cw, ch]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(cw!, ch!) }, [w, h])

test('Bot replies are bubbles by default: left, character on the first of a turn, cards stay full width, wide content scrolls inside', async ({ page, env, theme }) => {
  const e = env as Env
  expect((await call(e, 'GET', '/api/settings')).messageBubbles).toBe('on')
  const raw = readFileSync(e.fakeScript, 'utf8')
  writeFileSync(e.fakeScript, JSON.stringify({ ...JSON.parse(raw), 'bb-md': { match: 'bb-md', tool: 'none', input: {}, reply: SAMPLE }, 'bb-write': { match: 'bb-write', tool: 'box_write_file', input: { path: 'bb.txt', content: 'hello' } } }))
  try {
    await page.keyboard.press('ControlOrMeta+Shift+t') // Dev mode: tool rows show
    await expect(page.getByText('Dev mode on')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 07')
    await page.keyboard.press('Enter')
    const box = page.locator('.composer textarea')
    await expect(box).toBeVisible()
    const send = async (t: string) => { await box.fill(t); await box.press('Enter') }
    await send('bb-md')
    await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 30_000 })
    await expect(page.locator('.bub-agent .md h1')).toBeVisible()
    await send('bb-write') // auto-runs at the default level: a tool row
    await expect(page.locator('.tool-group-head, .tool-head').first()).toBeVisible({ timeout: 30_000 })
    const s = await call(e, 'GET', '/api/settings')
    await call(e, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
    await send('bb-write')
    const card = page.locator('.approval.pending')
    await expect(card).toBeVisible({ timeout: 30_000 })
    expect(await card.evaluate((n) => !!n.closest('.bub'))).toBe(false) // cards are not bubbles

    const bub = page.locator('.transcript.bubbles .bub-agent .assistant').filter({ has: page.locator('.md h1') }).first()
    await expect(page.locator('.turn-ava')).toHaveCount(3) // one character per Bot turn (three owner messages sent)
    const b = (await bub.boundingBox())!, a = (await page.locator('.turn-ava').first().boundingBox())!, col = (await page.locator('.transcript-col').boundingBox())!
    expect(a.x + a.width).toBeLessThan(b.x) // character sits left of the first bubble
    expect(b.x - col.x).toBeGreaterThanOrEqual(36) // bubbles share the 38px column
    expect(await bub.evaluate((n) => getComputedStyle(n).borderTopLeftRadius)).toBe('18px')
    expect(await bub.evaluate((n) => getComputedStyle(n).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
    // wide content scrolls inside the bubble, never past it
    for (const sel of ['.md-table', '.codeblock pre']) {
      const w = await bub.locator(sel).first().evaluate((n) => ({ sw: n.scrollWidth, cw: n.clientWidth, right: n.getBoundingClientRect().right }))
      expect(w.right, sel).toBeLessThanOrEqual(b.x + b.width)
      if (sel !== '.md-table') expect(w.sw, `${sel} scrolls`).toBeGreaterThan(w.cw) // a table may also wrap its cells
    }
    const sizes: [number, number][] = [[1440, 900], [760, 900]]
    for (const [w, h] of sizes) {
      await resize(e, w, h)
      await page.waitForTimeout(400)
      await page.locator('.transcript').evaluate((n) => { n.scrollTop = n.scrollHeight })
      if (OUT) await page.screenshot({ path: `${OUT}/chat-${theme}-${w}.png` })
    }
    await call(e, 'POST', '/api/approvals/deny-all').catch(() => {})
  } finally { writeFileSync(e.fakeScript, raw) }
})

test('crew chat keeps sender names on bubbles', async ({ page, env, theme }) => {
  const e = env as Env
  await page.keyboard.press('ControlOrMeta+Shift+t')
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
  const box = page.locator('.composer textarea')
  await box.fill('hello crew')
  await box.press('Enter')
  await expect(page.locator('.sender-run.first .sender-name').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.typing-row')).toHaveCount(0, { timeout: 30_000 })
  await expect(page.locator('.transcript.bubbles .bub-agent').first()).toBeVisible()
  for (const [w, h] of [[1440, 900], [760, 900]] as [number, number][]) {
    await resize(e, w, h)
    await page.waitForTimeout(400)
    if (OUT) await page.screenshot({ path: `${OUT}/crew-${theme}-${w}.png` })
  }
})

test('prose stays selectable: messageBubbles off drops the bubble layer', async ({ page, env }) => {
  const e = env as Env
  const s = await call(e, 'GET', '/api/settings')
  await call(e, 'PUT', '/api/settings', { ...s, messageBubbles: 'off' })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 07')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea')
  await box.fill('hi')
  await box.press('Enter')
  await expect(page.locator('.assistant .md').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.transcript.bubbles')).toHaveCount(0)
  await expect(page.locator('.turn-ava').first()).toBeVisible()
  await call(e, 'PUT', '/api/settings', { ...(await call(e, 'GET', '/api/settings')), messageBubbles: s.messageBubbles })
})
