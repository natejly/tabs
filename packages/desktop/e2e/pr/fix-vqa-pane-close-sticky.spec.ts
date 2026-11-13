import { deleteBotsItCreates, expect, test } from '../fixtures'

const OUT = '/Users/natejly/Desktop/personal-agent/qa-shots/vqa-b/after'
deleteBotsItCreates()
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
  return r.json() as Promise<any>
}

test('the pane close button stays pinned to the tab strip while tabs overflow and scroll', async ({ page, env }, info) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Tabs Bot' })
  for (const n of ['alpha-long-name.md', 'bravo-long-name.md', 'charlie-long-name.md']) await call(env, 'POST', '/api/files', { agentId: bot.id, name: n, text: `# ${n}\n` })
  for (const n of ['alpha-long-name.md', 'bravo-long-name.md', 'charlie-long-name.md']) {
    await page.locator('.rail').getByRole('button', { name: 'Files', exact: true }).click()
    await page.locator('.lib-rail .lib-row', { hasText: 'Tabs Bot' }).click()
    await page.locator('.lib-card-main', { hasText: n.replace('.md', '') }).first().click()
    await page.getByRole('button', { name: /Open beside chat/ }).click()
    await page.locator('aside[aria-label="Bot panel"]').waitFor()
  }
  const pane = page.locator('aside[aria-label="Bot panel"]')
  const strip = pane.locator('.pane-tabs')
  const x = pane.locator('.pane-close')
  const edge = async () => ({ s: (await strip.boundingBox())!, x: (await x.boundingBox())! })
  const overflow = await strip.evaluate((e) => e.scrollWidth > e.clientWidth)
  await page.screenshot({ path: `${OUT}/${info.project.name}-pane-close-0.png` })
  const a = await edge()
  expect(a.x.x + a.x.width).toBeLessThanOrEqual(a.s.x + a.s.width + 1)
  expect(a.x.x + a.x.width).toBeGreaterThan(a.s.x + a.s.width - 40)
  await strip.evaluate((e) => { e.scrollLeft = e.scrollWidth })
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/${info.project.name}-pane-close-1.png` })
  const b = await edge()
  expect(Math.abs(b.x.x - a.x.x)).toBeLessThan(2) // did not scroll away with the tabs
  console.log('overflow', overflow)
})
