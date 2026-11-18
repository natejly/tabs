import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, setMainSize, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const OUT = process.env.VQA_OUT
type Env = { url: string; token: string; app: any }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}
const shot = async (page: Page, name: string) => { if (OUT) { mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: `${OUT}/${name}.png` }) } }

test('long composer placeholder is cut with an ellipsis, routine switch uses the theme color', async ({ page, env, theme }) => {
  const e = env as unknown as Env
  // long Bot name: the placeholder is cut with an ellipsis (textarea keeps text-overflow)
  await setMainSize(e.app, page, 1440, 900)
  await page.locator('.rail').getByRole('button', { name: /Quarterly Financial/ }).first().click()
  await page.locator('.composer textarea').waitFor()
  await page.waitForTimeout(400)
  await shot(page, `composer-${theme}`)
  expect(await page.locator('.composer textarea').getAttribute('placeholder')).toMatch(/^Message .{1,36}…$/)
  // routine switch uses the theme accent like every other switch
  const main = ((await call(e, 'GET', '/api/agents')) as { id: string; isMain?: boolean }[]).find((a) => a.isMain)! // routines are on the Bot editor now: the main Bot has the Daily brief
  await page.locator(`.rail-bot[data-id="${main.id}"]`).click()
  await openSettingsPage(page, 'Routines')
  // the Switch primitive is a hidden checkbox (role=switch) with its colour on the .ui-track beside it
  const sw = page.locator('.routine-item input[role="switch"][aria-checked="true"]').first()
  await sw.waitFor({ state: 'attached' })
  await shot(page, `routines-${theme}`)
  const [a, b] = await page.evaluate(() => [getComputedStyle(document.querySelector('.routine-item input[role="switch"][aria-checked="true"] + .ui-track')!).backgroundColor, getComputedStyle(document.documentElement).getPropertyValue('--accent')])
  console.log('SWITCH', a, b)
  const probe = await page.evaluate(() => { const d = document.createElement('div'); d.style.background = getComputedStyle(document.documentElement).getPropertyValue('--accent'); document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c })
  expect(a).toBe(probe)
})
