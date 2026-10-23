// Real-app check of the approval cards: run packages/server/scripts/approvals-demo.ts first, then
//   PORT=<its port> BOATHOUSE_DATA_ROOT=<its root> OUT=<dir> node scripts/approvals-live.mjs
// Sends the prompt, then shoots the cards in the chat and in Activity (light/dark, plain and Tweaker mode, collapsed and expanded).
import { _electron as electron } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = process.env.BOATHOUSE_DATA_ROOT, port = process.env.PORT, out = process.env.OUT
if (!root || !port || !out) throw new Error('set PORT, BOATHOUSE_DATA_ROOT and OUT')
mkdirSync(out, { recursive: true })
const url = `http://localhost:${port}`
const token = JSON.parse(readFileSync(join(root, 'server.json'), 'utf8')).token
const call = async (method, path, body) => (await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json().catch(() => ({}))
const agentId = JSON.parse(readFileSync(join(root, 'demo-ids.json'), 'utf8')).main
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await call('POST', '/api/onboarding/complete')
const app = await electron.launch({
  args: [join(dirname(fileURLToPath(import.meta.url)), '..'), `--user-data-dir=${mkdtempSync(join(tmpdir(), 'approvals-live-'))}`],
  env: { ...process.env, PORT: port, BOATHOUSE_DATA_ROOT: root, BOATHOUSE_NO_DAEMON: '1' },
})
try {
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1300, 1500); w.show() })
  await page.locator('.rail').waitFor()
  await call('POST', '/api/sendPrompt', { agentId, messageId: 'live-1', text: 'Tidy up please' })
  await page.locator('.approval.pending').first().waitFor({ timeout: 30_000 }).catch(async (e) => { await page.screenshot({ path: join(out, 'fail.png') }); throw e })
  await sleep(1500)
  const nav = (view) => app.evaluate(({ BrowserWindow }, v) => BrowserWindow.getAllWindows()[0].webContents.send('desktop:navigate', v), view)
  const shot = async (name) => { await sleep(500); await page.screenshot({ path: join(out, `${name}.png`) }); console.log(name) }
  const cards = () => page.locator('.approval').first().scrollIntoViewIfNeeded()
  for (const theme of ['light', 'dark']) {
    await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), theme })
    for (const tweaker of [false, true]) {
      await page.evaluate((t) => window.desktop.setAdvancedMode(t), tweaker)
      await page.reload(); await page.locator('.approval.pending').first().waitFor(); await sleep(1200)
      await page.evaluate(() => document.querySelector('[role=dialog] button[aria-label="Close"]')?.click())
      await cards()
      await shot(`chat-${theme}${tweaker ? '-tweaker' : ''}`)
      if (tweaker) continue
      // expand "show more", "Show all", Details
      for (const b of await page.locator('.pres-more').all()) await b.click().catch(() => {})
      for (const d of await page.locator('.approval details summary').all()) await d.click().catch(() => {})
      await cards()
      await shot(`chat-${theme}-expanded`)
    }
    await nav('activity'); await sleep(1500)
    await shot(`activity-${theme}`)
    await nav('chat')
  }
} finally { await app.close().catch(() => {}) }
