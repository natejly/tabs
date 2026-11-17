import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { call } from '../chatfix'
import { expect, setMainSize, test } from '../fixtures'
import { openStagePanel } from '../stage'

// PLAN_SHOTS=<dir> saves screenshots named by theme.
const SHOTS = process.env.PLAN_SHOTS
const STEPS = [
  { id: 'a', content: 'Find venues near the office', status: 'completed' },
  { id: 'b', content: 'Request quotes from the top three', status: 'completed' },
  { id: 'c', content: 'Email the venue to hold Friday', status: 'in_progress' },
  { id: 'd', content: 'Summarise the options', status: 'pending', dependsOn: ['c'] },
  { id: 'e', content: 'Post the summary to the team', status: 'pending', dependsOn: ['d'] },
]
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  const input = { todos: STEPS }
  writeFileSync(env.fakeScript, JSON.stringify({ 'plan-compact': { match: 'plan compact', tool: '', input: {}, steps: [{ tool: 'todo_write', input }, { tool: 'todo_write', holdMs: 40_000, input }] }, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('Todo pane plan card: one card, 15px rows 28px apart, 14px icons', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  const bot = await call(e, 'POST', '/api/agents', { name: 'Plan Bot' })
  await page.reload(); await page.locator('.rail').waitFor()
  await setMainSize(e.app, page, 1440, 900)
  await page.locator('.rail').getByRole('button', { name: 'Plan Bot', exact: true }).click()
  const area = page.locator('.composer textarea')
  await area.fill('plan compact'); await area.press('Enter')
  const panel = await openStagePanel(page, 'Details')
  const card = panel.locator('.plan-card')
  await expect(card.locator('.plan-item')).toHaveCount(3, { timeout: 30_000 })
  await card.getByRole('button', { name: '2 done' }).click()
  await expect(card.locator('.plan-item')).toHaveCount(5)

  const m = await card.evaluate((c) => {
    const cs = (el: Element) => getComputedStyle(el)
    const items = [...c.querySelectorAll('.plan-item')] as HTMLElement[]
    const tops = items.map((i) => i.getBoundingClientRect().top)
    const box = (sel: string) => { const r = c.querySelector(sel)!.getBoundingClientRect(); return [r.width, r.height] }
    // spin uses offsetWidth: it rotates, so its bounding rect grows
    return {
      card: [cs(c).borderTopWidth, cs(c).borderTopLeftRadius], itemBorder: items.map((i) => cs(i).borderTopWidth), itemBg: items.map((i) => cs(i).backgroundColor),
      fs: cs(c.querySelector('.plan-content')!).fontSize, spin: [(c.querySelector('.plan-spin') as HTMLElement).offsetWidth, (c.querySelector('.plan-spin') as HTMLElement).offsetHeight], ring: box('.plan-ring'), check: box('.plan-completed .plan-ico svg'),
      run: cs(items[0]!.querySelector('.plan-content')!).color, pend: cs(items[1]!.querySelector('.plan-content')!).color,
      after: c.querySelectorAll('.plan-after').length, reasons: c.querySelectorAll('.plan-reason').length,
      pitch: [0].map((i) => Math.round(tops[i + 1]! - tops[i]!)),
    }
  })
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/plan-compact-${theme}.png` }); await card.screenshot({ path: `${SHOTS}/plan-compact-card-${theme}.png` }) }
  expect(m.card).toEqual(['1px', '12px']); expect(m.itemBorder.every((b) => b === '0px')).toBe(true); expect(m.itemBg.every((b) => b === 'rgba(0, 0, 0, 0)')).toBe(true)
  expect(m.fs).toBe('15px'); expect(m.spin).toEqual([14, 14]); expect(m.ring).toEqual([14, 14]); expect(m.check).toEqual([14, 14])
  expect(m.run).not.toBe(m.pend); expect(m.after).toBe(2); expect(m.reasons).toBe(0) // 'waiting on' is not repeated beside after:
  for (const p of m.pitch) expect(Math.abs(p - 28)).toBeLessThanOrEqual(1)

  await call(e, 'POST', `/api/agents/${bot.id}/interrupt`).catch(() => {})
})
