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

const RESULT = { ok: true, grant: 'owner', secrets: false }
const COMPUTERS = [
  { name: 'studio', os: 'macOS', online: true, url: 'http://100.64.0.6:4000', auto: true },
  { name: 'box', os: 'linux', online: true, url: 'https://box.example.ts.net' },
  { name: 'laptop', os: 'windows', online: true },
  { name: 'old', os: 'linux', online: false },
]
const SERVING = { state: 'on', ip: '100.64.0.1', address: 'http://100.64.0.1:4000', reachable: true }

test('Serving lists the computers: one that is open to others pairs right there, another asks for its code', async ({ page, env }, info) => {
  await fake(env.app, 'desktop:tailnetComputers', COMPUTERS)
  await fake(env.app, 'desktop:pairWithHome', RESULT)
  await fake(env.app, 'desktop:localServing', { ...SERVING, autoPair: true })
  await openSettingsPage(page, 'backends')
  const sec = page.getByRole('region', { name: 'Your other computers' })
  const row = (name: string) => sec.locator('.set-row').filter({ has: page.getByText(name, { exact: true }) })
  await expect(row('laptop')).toContainText('not open to other computers')
  await expect(row('old')).toContainText('Offline')
  await expect(row('old').getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Re-check' })).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('serving-computers.png') })

  await row('studio').getByRole('button', { name: 'Pair with studio' }).click()
  await expect.poll(() => calls(env.app, 'desktop:pairWithHome')).toEqual([{ url: 'http://100.64.0.6:4000' }])
  await expect(sec.getByRole('status')).toContainText('studio')

  await row('box').getByRole('button', { name: 'Enter a code for box' }).click()
  const dlg = page.getByRole('dialog', { name: 'Pair another computer' })
  await expect(dlg.getByLabel('Its address')).toHaveValue('https://box.example.ts.net')
  await expect(dlg.getByLabel('Pairing code')).toBeFocused()
  await dlg.screenshot({ path: info.outputPath('pair-another-computer.png') })
})

test('a refused pairing says why, and saying no to the confirmation is not an error', async ({ page, env }) => {
  await fake(env.app, 'desktop:tailnetComputers', COMPUTERS)
  await fake(env.app, 'desktop:pairWithHome', { ok: false, error: 'That computer could not ask Tailscale who is calling.' })
  await openSettingsPage(page, 'backends')
  const sec = page.getByRole('region', { name: 'Your other computers' })
  await sec.getByRole('button', { name: 'Pair with studio' }).click()
  await expect(sec.getByRole('alert')).toContainText('could not ask Tailscale')
  await fake(env.app, 'desktop:pairWithHome', { ok: false, error: 'Cancelled' })
  await sec.getByRole('button', { name: 'Pair with studio' }).click()
  await expect(sec.getByRole('alert')).toHaveCount(0)
})

test('the Serving switch turns pairing by itself on, and says what that does', async ({ page, env }, info) => {
  await fake(env.app, 'desktop:tailnetComputers', [])
  await fake(env.app, 'desktop:localServing', { ...SERVING, autoPair: false })
  await fake(env.app, 'desktop:localAutoPair', { ...SERVING, autoPair: true })
  await openSettingsPage(page, 'backends')
  const sw = page.getByRole('switch', { name: 'Pair my computers automatically' })
  await expect(sw).not.toBeChecked()
  await fake(env.app, 'desktop:localServing', { ...SERVING, autoPair: true }) // the page asks again after a change
  await sw.click()
  await expect(sw).toBeChecked()
  expect(await calls(env.app, 'desktop:localAutoPair')).toEqual([true])
  await expect(page.getByText(/Your computers on the same Tailscale account pair by themselves/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('serving.png') })
})

test('a computer paired one way offers the other direction, and one paired both ways says so', async ({ page, env }) => {
  await fake(env.app, 'desktop:tailnetComputers', [
    { name: 'studio', os: 'macOS', online: true, url: 'http://100.64.0.6:4000', paired: true, backendId: 'b1' },
    { name: 'box', os: 'linux', online: true, url: 'http://100.64.0.7:4000', paired: true, backendId: 'b2', both: true },
  ])
  await fake(env.app, 'desktop:pairBack', 'old')
  await openSettingsPage(page, 'backends')
  const sec = page.getByRole('region', { name: 'Your other computers' })
  await expect(sec.locator('.set-row').filter({ hasText: 'box' }).first()).toContainText('Each can run Bots and coding sessions on the other')
  await expect(sec.getByRole('button', { name: 'Pair both ways with box' })).toHaveCount(0)
  await sec.getByRole('button', { name: 'Pair both ways with studio' }).click()
  await expect(sec.getByRole('alert')).toContainText('update Tabs on studio')
  expect(await calls(env.app, 'desktop:pairBack')).toEqual(['b1'])
  await fake(env.app, 'desktop:pairBack', 'both')
  await sec.getByRole('button', { name: 'Pair both ways with studio' }).click()
  await expect(sec.getByRole('status')).toContainText('studio and this computer can now use each other')
})
