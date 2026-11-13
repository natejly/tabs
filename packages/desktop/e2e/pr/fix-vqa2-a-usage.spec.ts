import { mkdirSync } from 'node:fs'
import { expect, setMainSize, stubApi, test } from '../fixtures'
import { mockUsageRange } from '../../src/renderer/src/lib/mock'

const OUT = process.env.VQA_OUT
test('Usage: head panels carry no settings-row chrome and By Bot rows stay inside their card', async ({ page, env, request }) => {
  void request
  const e = env as unknown as { url: string; token: string; app: any }
  const agents = (await (await fetch(e.url + '/api/agents', { headers: { authorization: `Bearer ${e.token}` } })).json()) as { id: string }[]
  await stubApi(page, /\/api\/usage\/range/, (r) => ({ json: mockUsageRange(agents.slice(0, 6).map((a) => a.id), (new URL('http://x' + r.path).searchParams.get('range') as any) ?? '7d') }))
  await setMainSize(e.app, page, 1440, 900)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.set-nav').getByRole('tab', { name: 'Usage', exact: true }).click()
  await expect(page.locator('.u-head')).toBeVisible()
  await page.waitForTimeout(500)
  const panels = await page.locator('.u-head > :not(.sec-title)').evaluateAll((els) => els.map((el) => { const c = getComputedStyle(el); const b = getComputedStyle(el, '::before'); return { border: c.borderLeftWidth + c.borderTopWidth, pad: c.paddingLeft, before: b.content } }))
  for (const p of panels) { expect(p.border).toBe('0px0px'); expect(p.pad).toBe('0px'); expect(p.before).toMatch(/none|normal/) }
  const over = await page.locator('[aria-label="By Bot"]').evaluate((card) => { const r = card.getBoundingClientRect(); return Array.from(card.querySelectorAll('.u-row > *')).filter((c) => c.getBoundingClientRect().right > r.right + 0.5).length })
  expect(over).toBe(0)
  if (OUT) { mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: `${OUT}/usage-7d-1440.png` }) }
})
