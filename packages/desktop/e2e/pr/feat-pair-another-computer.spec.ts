import type { ElectronApplication } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Pair another computer lists the owner's Tailscale computers. Every channel is a stub: never the owner's tailnet.
type G = { calls?: Record<string, unknown[]>; kept?: Map<string, unknown> }
const fake = (app: ElectronApplication, channel: string, value: unknown) => app.evaluate(({ ipcMain }, [ch, v]) => {
  const g = globalThis as unknown as G
  const all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers
  const kept = (g.kept ??= new Map())
  if (!kept.has(ch as string)) kept.set(ch as string, all.get(ch as string))
  g.calls = { ...g.calls, [ch as string]: [] }
  all.set(ch as string, (_e: unknown, arg: unknown) => { g.calls![ch as string]!.push(arg); return v })
}, [channel, value] as const)
test.afterEach(async ({ env }) => {
  await env.app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as G
    const all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers
    for (const [ch, h] of g.kept ?? []) all.set(ch, h)
    g.kept = undefined
  })
})
const calls = (app: ElectronApplication, channel: string) => app.evaluate((_, ch) => (globalThis as unknown as G).calls?.[ch] ?? [], channel)

test('the list fills in an address, and a computer that opted in pairs without a code', async ({ page, env }, info) => {
  await fake(env.app, 'desktop:tailnetComputers', [
    { name: 'studio', os: 'macOS', online: true, url: 'http://100.64.0.6:4000', auto: true },
    { name: 'box', os: 'linux', online: true, url: 'https://box.example.ts.net' },
    { name: 'laptop', os: 'windows', online: true },
    { name: 'old', os: 'linux', online: false },
  ])
  await fake(env.app, 'desktop:pairWithHome', { ok: true, grant: 'owner', secrets: false })
  await openSettingsPage(page, 'backends')
  await page.getByRole('button', { name: 'Pair another computer' }).click()
  const dlg = page.getByRole('dialog', { name: 'Pair another computer' })
  const row = (name: string) => dlg.getByRole('group', { name, exact: true })
  await expect(row('laptop')).toContainText('not open to other computers')
  await expect(row('old')).toContainText('Offline')
  await expect(row('old').getByRole('button')).toHaveCount(0)
  await row('box').getByRole('button', { name: 'Choose' }).click()
  await expect(dlg.getByLabel('Its address')).toHaveValue('https://box.example.ts.net')
  await expect(dlg.getByLabel('Pairing code')).toBeFocused()
  await dlg.screenshot({ path: info.outputPath('pair-another-computer.png') })
  await row('studio').getByRole('button', { name: 'Pair', exact: true }).click()
  await expect.poll(() => calls(env.app, 'desktop:pairWithHome')).toEqual([{ url: 'http://100.64.0.6:4000' }])
})

test('the Serving switch turns pairing without a code on', async ({ page, env }, info) => {
  const on = { state: 'on', ip: '100.64.0.1', address: 'http://100.64.0.1:4000', reachable: true }
  await fake(env.app, 'desktop:localServing', { ...on, autoPair: false })
  await fake(env.app, 'desktop:localAutoPair', { ...on, autoPair: true })
  await openSettingsPage(page, 'backends')
  const sw = page.getByRole('switch', { name: 'Pair my Tailscale computers without a code' })
  await expect(sw).not.toBeChecked()
  await sw.click()
  await expect(sw).toBeChecked()
  expect(await calls(env.app, 'desktop:localAutoPair')).toEqual([true])
  await page.screenshot({ path: info.outputPath('serving.png') })
})
