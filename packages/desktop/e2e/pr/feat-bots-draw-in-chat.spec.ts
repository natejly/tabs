// A fresh Bot draws in chat with no setup: the widget shows whole (no scrollbar of its own), a button answers once and stays answered after a reload,
// and a Bot-made page reaches no network. SHOTS=<dir> also writes pictures.
import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

const rows = Array.from({ length: 40 }, (_, i) => ({ n: `Row ${i + 1}` }))
const spec = 'root = Card("Plan your trip", [Chart("bar", ["Mon","Tue","Wed"], [{name:"Hours", values:[3,5,4]}]), Progress(2, 5, "Steps done"), Table([{key:"n",label:"Name"}], data.rows), Row([Button("Morning", @ToAssistant("Morning")), Button("Evening", @ToAssistant("Evening"), "primary")])])'
const page_ = '<!doctype html><body style="color:var(--bh-fg,#000)"><pre id="o">loading</pre><script>const s=document.createElement("script");s.src="https://cdn.jsdelivr.net/npm/left-pad@1.3.0/index.js?d=1";s.onload=()=>o.textContent="SCRIPT LOADED";s.onerror=()=>o.textContent="script blocked";document.head.append(s)</script>'

test('a Bot draws in chat, a button answers once, and its page reaches nothing', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  test.info().annotations.push({ type: 'allow-console-error', description: 'left-pad.*Content Security Policy' }) // the blocked script is the point
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['draw-ui'] = { match: 'draw my trip', tool: 'ui_render', input: { title: 'Trip', spec, data: { rows } } }
  script['draw-page'] = { match: 'draw the page', tool: 'html_render', input: { title: 'Page', html: page_ } }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  const name = 'Draws By Default'
  await call('POST', '/api/agents', { name }) // no plugins or settings touched: drawing is on from the start
  const open = async () => {
    await boot()
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill(name)
    await page.keyboard.press('Enter')
    await expect(shownChat(page).box).toHaveAttribute('placeholder', new RegExp(`^Message ${name}`))
  }
  const say = async (text: string) => { await shownChat(page).box.fill(text); await shownChat(page).box.press('Enter') }
  const shot = async (n: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${n}-${test.info().project.name}.png` }) }
  await open()
  await say('draw my trip')
  const card = page.locator(`${SHOWN_CHAT} .transcript .gu-card-chat:not([aria-busy])`).first()
  await expect(card.locator('.gu-chart svg')).toBeVisible({ timeout: 30_000 })
  await expect(card.locator('tbody tr')).toHaveCount(20)
  expect(await card.locator('.gu-card-body').evaluate((e) => e.scrollHeight - e.clientHeight), 'no scrollbar inside the card').toBeLessThanOrEqual(1)
  await card.getByRole('button', { name: 'Show all 40 rows' }).click()
  await expect(card.locator('tbody tr')).toHaveCount(40)

  await card.getByRole('button', { name: 'Evening' }).click()
  await expect(card.locator('.gu-answered')).toHaveText('Answered: Evening')
  await expect(card.getByRole('button', { name: 'Morning' })).toBeDisabled()
  const sent = page.locator(`${SHOWN_CHAT} .transcript`).getByText(/From the "Trip" app.*Button: "Evening"/)
  await expect(sent).toHaveCount(1)
  await card.locator('.gu-answered').scrollIntoViewIfNeeded()
  await shot('answered')

  await open()
  await expect(card.locator('.gu-answered')).toHaveText('Answered: Evening', { timeout: 30_000 })
  await expect(card.getByRole('button', { name: 'Evening' })).toBeDisabled()
  await card.getByRole('button', { name: 'Open in panel' }).click()
  const panel = page.locator('aside.stage')
  await expect(panel.locator('.gu-answered')).toBeVisible()
  await shot('panel')
  await page.keyboard.press('ControlOrMeta+w')

  await say('draw the page')
  const frame = page.frameLocator(`${SHOWN_CHAT} .transcript .canvas-card iframe`)
  await expect(frame.locator('#o')).toHaveText(/script/i, { timeout: 30_000 })
  await expect(frame.locator('#o')).toHaveText('script blocked')
  await shot('page')
})
