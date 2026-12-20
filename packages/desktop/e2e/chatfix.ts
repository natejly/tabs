import { mkdirSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, setMainSize, SHOWN_CHAT } from './fixtures'

type Env = { url: string; token: string; fakeScript: string; app: any }
export const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}
const PARA = 'The quarterly numbers are in and the short version is that revenue grew while costs stayed flat, which is the pattern we hoped for when we froze hiring in the spring.'
export const LONG = [PARA, '', PARA, '', '- first point about the audit', '- second point about the audit', '', '```ts', 'export const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0)', '```', '', PARA].join('\n')

/** A Bot with a long scripted thread (several long Bot replies in a row), selected and scrolled to the bottom. Returns the Bot id. */
export async function longChat(page: Page, env: Env, name = 'Fix Bot', turns = 4): Promise<string> {
  writeFileSync(env.fakeScript, JSON.stringify({ 'cf-long': { match: 'cf long', tool: '', input: {}, reply: LONG }, 'cf-short': { match: 'cf short', tool: '', input: {}, reply: 'Short reply.' } }))
  const bot = await call(env, 'POST', '/api/agents', { name })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name, exact: true }).click()
  for (let i = 0; i < turns; i++) {
    await call(env, 'POST', '/api/sendPrompt', { agentId: bot.id, text: i % 2 ? 'cf short' : 'cf long', messageId: crypto.randomUUID() })
    await expect(page.locator(`${SHOWN_CHAT} .assistant`).nth(i)).toBeVisible({ timeout: 30_000 })
  }
  return bot.id
}

/** Full-window screenshots at 1440 and 900 into CHATFIX_SHOTS (set by the QA run), named <phase>-<name>-<width>-<theme>. */
export async function shoot(page: Page, env: Env, name: string, theme: string, widths = [1440, 900]) {
  const dir = process.env.CHATFIX_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  for (const w of widths) {
    await setMainSize(env.app, page, w, 900)
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${dir}/${process.env.CHATFIX_PHASE ?? 'after'}-${name}-${w}-${theme}.png` })
  }
}
