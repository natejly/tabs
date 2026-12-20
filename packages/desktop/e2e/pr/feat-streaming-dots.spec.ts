import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { devOn } from '../devMode'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const SHOTS = process.env.SD_SHOTS ?? '/tmp/claude-1001/stream-dots'
mkdirSync(SHOTS, { recursive: true })

type Env = { url: string; token: string; fakeScript: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}

test('dots show only while reply text streams (not the silent start or hidden tool calls) and go when it ends or an approval waits', async ({ page, env }, info) => {
  const e = env as unknown as Env
  const raw = readFileSync(e.fakeScript, 'utf8')
  writeFileSync(e.fakeScript, JSON.stringify({
    ...JSON.parse(raw),
    'sd-silent': { match: 'sd-silent', tool: 'none', input: {}, reply: 'Finally here.', holdMs: 2500 },
    'sd hold calendar': { match: 'sd hold calendar', steps: [{ tool: 'calendar_list', input: {} }, { tool: 'calendar_list', input: {}, holdMs: 60_000 }] },
    'sd-ask': { match: 'sd-ask', tool: 'box_write_file', input: { path: 'sd.txt', content: 'hello' } },
  }))
  const dots = page.getByTestId('stream-dots'), presence = page.locator('.presence')
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${info.project.name}-${n}.png` })
  try {
    await call(e, 'PUT', '/api/settings', { ...(await call(e, 'GET', '/api/settings')), showBotToolCalls: false })
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 05')
    await page.keyboard.press('Enter')
    const box = page.getByPlaceholder('Message Bot 05')
    await expect(box).toBeVisible()
    const send = async (t: string) => { await box.fill(t); await box.press('Enter') }

    // Before the first token.
    await send('sd-silent')
    await expect(presence).toBeVisible({ timeout: 10_000 }) // no text yet: the character and status line, never the dots
    await expect(dots).toHaveCount(0)
    await shot('1-before-first-token')
    await expect(page.getByText('Finally here.')).toBeVisible({ timeout: 30_000 })
    await expect(dots).toHaveCount(0, { timeout: 10_000 }) // turn over

    // While text streams in plain mode the bubble waits until it is finished (visibility.ts): the dots are the only sign of life.
    const long = (t: string) => `${t} ` + Array.from({ length: 250 }, (_, i) => `w${i}`).join(' ')
    await send(long('sd-stream'))
    await expect(dots).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/Mock reply: .*sd-stream w0/)).toHaveCount(0)
    await shot('2-streaming-plain')
    await expect(page.getByText(/Mock reply: .*sd-stream w0/).last()).toBeVisible({ timeout: 30_000 })
    await expect(dots).toHaveCount(0, { timeout: 10_000 })
    await shot('3-after-turn')

    // A tool call with tool rows hidden: no tool row, the character up during the silent stretch.
    await send('sd hold calendar')
    await expect(presence).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(1500)
    await expect(page.locator('.tool-group-head, .tool-head')).toHaveCount(0)
    await expect(presence).toBeVisible() // a tool call is not text: the character, not the dots
    await expect(dots).toHaveCount(0)
    await shot('4-hidden-tool-call')
    await page.keyboard.press('Escape') // the owner stops the turn: the dots go with it
    await page.getByRole('button', { name: /^Stop/ }).click().catch(() => {})
    await expect(dots).toHaveCount(0, { timeout: 15_000 })

    // An approval card waits on the owner: dots hide.
    const s = await call(e, 'GET', '/api/settings')
    await call(e, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
    await send('sd-ask')
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toBeVisible({ timeout: 30_000 })
    await expect(dots).toHaveCount(0)
    await shot('5-approval-waiting')
    await call(e, 'POST', '/api/approvals/deny-all').catch(() => {})
  } finally { writeFileSync(e.fakeScript, raw) }
})

test('dev mode: the dots trail the text as it streams', async ({ page }, info) => {
  const dots = page.getByTestId('stream-dots')
  await devOn(page)
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 06')
  await page.keyboard.press('Enter')
  const box = page.getByPlaceholder('Message Bot 06')
  await expect(box).toBeVisible()
  await box.fill('sd-dev ' + Array.from({ length: 250 }, (_, i) => `w${i}`).join(' '))
  await box.press('Enter')
  await expect(page.locator('.md.streaming').last()).toBeVisible({ timeout: 15_000 })
  await expect(dots).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-6-streaming-dev.png` })
  await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 30_000 })
  await expect(dots).toHaveCount(0, { timeout: 10_000 })
}) 
