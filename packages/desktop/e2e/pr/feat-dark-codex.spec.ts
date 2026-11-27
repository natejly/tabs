import { mkdirSync } from 'node:fs'
import { FRAME, THEMES, contrast } from '@boathouse/protocol'
import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { openSettingsPage } from '../settingsNav'

// SHOTS=<dir> also saves main chat, Stage (Browser), a menu and Settings Appearance as <dir>/<NAME>-<theme>-{main,stage,menu,appearance}.png.
// NAME=before paints the previous dark palette over the new one (inline vars on <html>), NAME=after (default) is the live app.
const SHOTS = process.env.SHOTS
const NAME = process.env.NAME ?? 'after'
const OLD_DARK: Record<string, string> = {
  '--bg': '#111117', '--surface': '#17171f', '--surface-2': '#1d1d27', '--surface-hover': '#1f1f29', '--border': '#24242f', '--border-strong': '#3a3a4a',
  '--text': '#ededf3', '--text-2': '#c4c4d2', '--text-3': '#9b9bb0', '--accent': '#ececf2', '--accent-fg': '#111117', '--glass-rail-bg': '#0b0b10',
  '--accent-soft': 'rgba(190, 194, 255, 0.12)', '--code-bg': '#17171f',
}
const vars = (page: Page, names: string[]) => page.evaluate((n) => { const s = getComputedStyle(document.documentElement); return Object.fromEntries(n.map((k) => [k, s.getPropertyValue(k).trim().toLowerCase()])) }, names)
const hex = (c: string) => '#' + (c.match(/\d+/g) ?? []).slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('')

test('surface tokens are the new Codex-style graphite in dark and unchanged in light', async ({ page, theme }) => {
  const def = THEMES.find((t) => t.id === theme)!
  const v = await vars(page, ['--bg', '--surface', '--surface-2', '--surface-hover', '--border', '--border-strong', '--text', '--text-2', '--text-3', '--glass-rail-bg'])
  expect(v).toEqual({
    '--bg': def.t.bg, '--surface': def.t.surface, '--surface-2': def.t.surface2, '--surface-hover': def.t.surfaceHover, '--border': def.t.border, '--border-strong': def.t.borderStrong,
    '--text': def.t.text, '--text-2': def.t.text2, '--text-3': def.t.text3, '--glass-rail-bg': FRAME[def.base],
  })
  if (theme === 'dark') {
    expect([v['--glass-rail-bg'], v['--bg'], v['--surface'], v['--surface-2'], v['--border']]).toEqual(['#101010', '#171717', '#1e1e1e', '#252525', '#2a2a2a'])
    for (const k of ['--glass-rail-bg', '--bg', '--surface', '--surface-2', '--border', '--text', '--text-3']) {
      const ch = [1, 3, 5].map((i) => parseInt(v[k]!.slice(i, i + 2), 16))
      expect(Math.max(...ch) - Math.min(...ch), `${k} is neutral`).toBeLessThanOrEqual(2)
    }
  }
  // The panel the app paints is the --bg token.
  expect(hex(await page.evaluate(() => getComputedStyle(document.querySelector('.main')!).backgroundColor))).toBe(def.t.bg)
})

test('text roles keep 4.5:1 on every surface, live', async ({ page }) => {
  const names = ['--bg', '--surface', '--surface-2', '--surface-hover', '--text', '--text-2', '--text-3']
  const v = await vars(page, names)
  for (const k of ['--text', '--text-2', '--text-3']) for (const s of ['--bg', '--surface', '--surface-2', '--surface-hover']) expect(contrast(v[k]!, v[s]!), `${k} on ${s}`).toBeGreaterThanOrEqual(4.5)
})

test('Light, Dark and Midnight are offered, and picking one applies it', async ({ page, theme }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
  const group = page.getByRole('radiogroup', { name: 'Theme' })
  await expect(group.getByRole('radio')).toHaveCount(3)
  await expect(group.getByRole('radio')).toHaveText(['Light', 'Dark', 'Midnight'])
  await expect(group.getByRole('radio', { name: 'Auto' })).toHaveCount(0)
  const other = theme === 'dark' ? 'light' : 'dark'
  try {
    await group.getByRole('radio', { name: other === 'dark' ? 'Dark' : 'Light', exact: true }).click()
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(other)
  } finally {
    await group.getByRole('radio', { name: theme === 'dark' ? 'Dark' : 'Light', exact: true }).click() // the worker is shared with other specs
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme)
  }
})

test('screenshots (SHOTS=dir)', async ({ page, theme }) => {
  test.skip(!SHOTS, 'SHOTS not set')
  test.setTimeout(120_000)
  mkdirSync(SHOTS!, { recursive: true })
  if (NAME === 'before' && theme === 'dark') await page.evaluate((o) => { for (const [k, val] of Object.entries(o)) document.documentElement.style.setProperty(k, val) }, OLD_DARK)
  const p = (n: string) => `${SHOTS}/${NAME}-${theme}-${n}.png`
  await page.waitForTimeout(600)
  await page.screenshot({ path: p('main') })
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.locator('.stage-seg').getByRole('button', { name: 'Browser', exact: true }).click()
  await page.waitForTimeout(600)
  await page.screenshot({ path: p('stage') })
  await page.keyboard.press('ControlOrMeta+i')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: p('menu') })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
  await page.waitForTimeout(400)
  await page.screenshot({ path: p('appearance') })
})
