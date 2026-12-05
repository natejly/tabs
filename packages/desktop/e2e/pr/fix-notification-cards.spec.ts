import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, openBotChat, test } from '../fixtures'
import { openStagePanel } from '../stage'

// Toasts are floating cards: raised surface, 16px radius, 1px border, 20px padding, semibold title, pill actions (accent primary, faint Dismiss).
// NOTIF_SHOT=before|after saves a screenshot of an undo toast and an error toast together (large window only) under e2e/artifacts/notification-cards/; "before" skips the assertions.
const TAG = process.env.NOTIF_SHOT
const OUT = join(dirname(fileURLToPath(import.meta.url)), '../artifacts/notification-cards')
type Env = { url: string; token: string; fakeScript: string }
const api = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.status === 204 ? null : r.json()
}
let scriptBefore = ''
test.beforeEach(({ env }) => { scriptBefore = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(({ env }) => { writeFileSync(env.fakeScript, scriptBefore) })

test('toasts are card-shaped with pill actions; an error keeps its accent; Dismiss still dismisses', async ({ page, env, theme, size }) => {
  writeFileSync(env.fakeScript, JSON.stringify({ 'notif-fail': { match: 'notif fail now', tool: 'calendar_list', input: {}, failWith: 'The scripted provider said no' }, ...JSON.parse(scriptBefore) }, null, 2))
  const bots = (await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]
  await api(env, 'POST', '/api/routines', { agentId: bots.find((a) => a.name === 'Bot 02')!.id, name: 'Card me', prompt: 'log it', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  await page.reload(); await page.locator('.rail').waitFor()

  // an error toast (stays until dismissed)
  await openBotChat(page, 'Bot 11')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('notif fail now'); await box.press('Enter')
  const error = page.locator('[data-sileo-toast][data-state="error"]').first()
  await expect(error).toBeVisible({ timeout: 30_000 })
  // a normal toast with an action: deleting a routine offers Undo
  await page.locator('.rail-tile[aria-label="Bot 02"]').click()
  const pane = await openStagePanel(page, 'Details')
  await pane.getByRole('button', { name: 'More for Card me', exact: true }).first().click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const normal = page.locator('[data-sileo-toast]:not([data-state="error"])').filter({ has: page.locator('[data-sileo-button]') }).last()
  await expect(normal).toBeVisible()
  await page.mouse.move(2, 2)
  await page.waitForTimeout(1200) // spring + expand
  if (TAG && size.width >= 1600) { mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: join(OUT, `${TAG}-${theme}.png`) }) }
  if (TAG === 'before') return

  for (const toast of [normal, error]) {
    // the card surface is the toast's ::before; padding shows as where the title sits inside it
    const m = await toast.evaluate((el) => {
      const c = getComputedStyle(el, '::before'); const t = el.querySelector('[data-sileo-title]')!; const r = el.getBoundingClientRect(); const tr = el.querySelector('[data-sileo-header-inner][data-layer="current"]')!.getBoundingClientRect()
      return { radius: parseFloat(c.borderTopLeftRadius), top: c.borderTopWidth, left: c.borderLeftWidth, style: c.borderLeftStyle, weight: Number(getComputedStyle(t).fontWeight), x: tr.left - r.left, y: tr.top - r.top }
    })
    expect(m.radius).toBeGreaterThanOrEqual(14)
    expect(m.top).toBe('1px'); expect(m.left).toBe('1px'); expect(m.style).toBe('solid') // 1px all round: no coloured side stripe
    expect(m.weight).toBeGreaterThanOrEqual(600)
    expect(Math.abs(m.x - 20)).toBeLessThanOrEqual(2); expect(Math.abs(m.y - 20)).toBeLessThanOrEqual(2)
  }
  // primary action: accent pill
  const primary = normal.locator('[data-sileo-button]')
  const p = await primary.evaluate((e) => { const s = getComputedStyle(e); const root = getComputedStyle(document.documentElement); return { r: parseFloat(s.borderTopLeftRadius), bg: s.backgroundColor, h: e.getBoundingClientRect().height, accent: root.getPropertyValue('--accent').trim() } })
  expect(p.r).toBeGreaterThanOrEqual(18)
  expect(p.h).toBeGreaterThanOrEqual(34)
  const probe = await page.evaluate((a) => { const d = document.createElement('i'); d.style.color = a; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c }, p.accent)
  expect(p.bg).toBe(probe)
  // error: the title carries --bad, the normal one does not
  const bad = await page.evaluate(() => { const d = document.createElement('i'); d.style.color = 'var(--bad)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c })
  expect(await error.locator('[data-sileo-badge]').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(bad)
  await expect(normal.locator('[data-sileo-badge]')).toBeHidden() // no icon clutter on a normal toast
  // Dismiss still dismisses
  await error.hover() // a toast older than the newest folds to its title; hover opens it
  await error.locator('.bh-toast-dismiss').click()
  await expect(error).toHaveCount(0)
  await normal.locator('[data-sileo-button]').click() // Undo: brings the routine back
  await expect.poll(async () => ((await api(env, 'GET', '/api/routines')) as { name: string }[]).filter((r) => r.name === 'Card me').length).toBe(1)
  for (const r of (await api(env, 'GET', '/api/routines')) as { id: string; name: string }[]) if (r.name === 'Card me') await api(env, 'DELETE', `/api/routines/${r.id}`)
})
