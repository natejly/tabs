import { readFileSync, writeFileSync } from 'node:fs'
import { call, shoot } from '../chatfix'
import { expect, setMainSize, test } from '../fixtures'

const STEPS = ['Codex-like top rail', 'Simpler Settings', 'Audit fixes: chat surface (3 PRs)', 'Audit fixes: menus, rail, focus, copy (3 PRs)', 'Port Astryx primitives (PR A)', 'Review, merge, install, restart']
const plan = (s: string[]) => ({ todos: STEPS.map((content, i) => ({ id: `t${i + 1}`, content, status: s[i] })) })
// done, running, pending, pending, skipped, pending: held for 40 s so the states stay on screen
const MIXED = plan(['completed', 'in_progress', 'pending', 'pending', 'cancelled', 'pending'])
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ 'todo-mixed': { match: 'todo mixed', tool: '', input: {}, steps: [{ tool: 'todo_write', input: MIXED }, { tool: 'todo_write', holdMs: 40_000, input: MIXED }] }, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('plan card as a task list: three icon states, 14px rows 36px apart, quiet controls', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  const bot = await call(e, 'POST', '/api/agents', { name: 'Todo Bot' })
  await page.reload(); await page.locator('.rail').waitFor()
  await setMainSize(e.app, page, 1440, 900)
  await page.locator('.rail').getByRole('button', { name: 'Todo Bot', exact: true }).click()
  const area = page.locator('.composer textarea')
  await area.fill('todo mixed'); await area.press('Enter')
  const card = page.locator('.steer-plan')
  await expect(card.locator('.sp-row')).toHaveCount(6, { timeout: 30_000 })
  await expect(card.locator('[data-step="t2"]')).toHaveAttribute('data-status', 'running', { timeout: 20_000 })

  const m = await card.evaluate((c) => {
    const cs = (el: Element) => getComputedStyle(el)
    const sc = c.querySelector('.sp-card') as HTMLElement
    const ico = (id: string) => c.querySelector(`[data-step="${id}"] .sp-ico`) as HTMLElement
    const txt = (id: string) => c.querySelector(`[data-step="${id}"] .sp-text`) as HTMLElement
    const tops = ['t3', 't4'].map((id) => c.querySelector(`[data-step="${id}"]`)!.getBoundingClientRect().top) // single-line rows (no sub-line)
    const rect = (el: Element) => { const r = el.getBoundingClientRect(); return [r.width, r.height] }
    const root = cs(document.documentElement)
    return {
      card: [cs(sc).borderTopLeftRadius, cs(sc).borderTopWidth, cs(sc).boxShadow], head: c.querySelectorAll('.sp-head').length,
      run: { box: rect(ico('t2')), border: cs(ico('t2')).borderTopStyle, dots: ico('t2').querySelectorAll('circle').length, anim: cs(ico('t2').querySelector('circle')!).animationName, color: cs(txt('t2')).color, fs: cs(txt('t2')).fontSize },
      next: { box: rect(ico('t3')), border: cs(ico('t3')).borderTopStyle, color: cs(txt('t3')).color },
      done: { box: rect(ico('t1')), bg: cs(ico('t1')).backgroundColor, check: ico('t1').querySelectorAll('polygon').length, color: cs(txt('t1')).color },
      skipped: { border: cs(ico('t5')).borderTopStyle, deco: cs(txt('t5')).textDecorationLine },
      pitch: tops.slice(1, 2).map((t, i) => Math.round(t - tops[i]!)), text: root.getPropertyValue('--text').trim(), text3: root.getPropertyValue('--text-3').trim(),
      above: c.querySelector('.sp-above')!.classList.contains('has'),
    }
  })
  expect(m.card).toEqual(['12px', '1px', 'none']); expect(m.head).toBe(0)
  expect(m.run).toMatchObject({ box: [20, 20], border: 'solid', dots: 3, anim: 'dot-pulse', fs: '14px' })
  expect(m.next).toMatchObject({ box: [20, 20], border: 'dashed' })
  expect(m.done).toMatchObject({ box: [20, 20], check: 1 }); expect(m.done.bg).not.toBe('rgba(0, 0, 0, 0)')
  expect(m.skipped).toEqual({ border: 'dashed', deco: 'line-through' })
  expect(m.run.color).not.toBe(m.next.color) // running text is primary, pending is muted
  expect(m.done.color).toBe(m.next.color)    // done is muted like pending
  for (const p of m.pitch) expect(Math.abs(p - 36)).toBeLessThanOrEqual(2)
  expect(m.above).toBe(false) // no workers, nothing to count

  // quiet controls: hidden at rest, shown on row hover; Pause lives in the menu
  const edit = card.locator('[data-step="t3"] .sp-ib').first()
  expect(await edit.evaluate((b) => getComputedStyle(b).opacity)).toBe('0')
  await card.locator('[data-step="t3"]').hover()
  await expect.poll(() => edit.evaluate((b) => getComputedStyle(b).opacity)).toBe('1')
  await card.locator('.sp-more > summary').click()
  await expect(card.getByRole('button', { name: 'Pause' })).toBeVisible()
  await card.locator('.sp-more > summary').click()

  // reduced motion: no pulse
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await card.locator('[data-step="t2"] .sp-ico circle').first().evaluate((c) => getComputedStyle(c).animationName)).toBe('none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  await shoot(page, e, 'todo', theme)
  await call(e, 'POST', `/api/agents/${bot.id}/interrupt`).catch(() => {})
})
