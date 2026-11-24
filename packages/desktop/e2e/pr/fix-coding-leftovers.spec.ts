import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessions } from '../stage'

// fix/coding-leftovers. Real server, fake engine (BOATHOUSE_FAKE_PROVIDER); only the engine list is stubbed, as in the other start-page specs.
// A scratch session lists /project and /discard (a repo session does not); @ lists files, then a Sessions group; files picked on the start page are staged and reach the first message.
test.use({ keys: false })
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-lo-')), name); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const png = (n: number, [r, g, b]: number[]): Buffer => {
  const chunk = (t: string, d: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: n }, () => [r, g, b]).flat())])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: n }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
const openComposer = async (page: Page) => { if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i'); await openSessions(page); await expect(page.getByTestId('ncs')).toBeVisible() }

test('scratch-only /project and /discard, @ sessions group, start-page attachments', async ({ page, env, theme, size }) => {
  test.setTimeout(180_000)
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'cc-lo-scratch-'))), 'scratch')
  await call(env, 'PUT', '/api/claude-code/config', { ...(await call(env, 'GET', '/api/claude-code/config')), scratchRoot: root })
  const repoId = (await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('lo-app') })).repoId
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await page.addInitScript((list) => {
    const orig = window.fetch.bind(window)
    ;(window as any).__starts = []; (window as any).__sends = []
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
      if (u.pathname === '/api/claude-code/sessions' && init?.method === 'POST') (window as any).__starts.push(JSON.parse(String(init.body)))
      if (/\/sessions\/[^/]+\/send$/.test(u.pathname) && init?.method === 'POST') (window as any).__sends.push(JSON.parse(String(init.body)))
      return orig(input, init)
    }
  }, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  const ncs = page.getByTestId('ncs')

  // 1. A repo session first (the @ list's sibling, and the one without /project and /discard).
  await ncs.getByRole('button', { name: /^Project:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'lo-app' }).click()
  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.fill('Sibling task in the repo'); await box.press('Enter')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(1)
  const repoSession = (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.title === 'Sibling task in the repo')
  expect(repoSession.repoId).toBe(repoId)
  const front = () => page.locator('[data-testid="code-session"]:visible')
  const tab = front()
  const msg = tab.getByLabel('Message to the session')
  await msg.fill('/')
  for (const n of ['/stop', '/diff', '/commit']) await expect(page.getByTestId('ct-slash')).toContainText(n)
  await expect(page.getByTestId('ct-slash')).not.toContainText('/project')
  await expect(page.getByTestId('ct-slash')).not.toContainText('/discard')
  await msg.fill('')

  // 1b. A second repo session: @ lists files, then a Sessions group with the sibling; picking it sends its id with the message.
  await openComposer(page)
  await box.fill('Second task in the repo'); await box.press('Enter')
  const second = front()
  await expect(second.locator('.ct-title')).toHaveText('Second task in the repo')
  const msgB = second.getByLabel('Message to the session')
  await msgB.fill('compare with @Sibling')
  const picker = page.getByTestId('ct-files')
  await expect(picker.locator('.ct-pick-group')).toHaveText('Sessions')
  await expect(picker.getByRole('option')).toHaveCount(1)
  await expect(picker.getByRole('option')).toContainText('@Sibling-task-in-the-repo')
  await page.screenshot({ path: shotPath('fix-coding-leftovers', `at-sessions-${tag}.png`) })
  await msgB.press('Enter')
  await expect(msgB).toHaveValue('compare with @Sibling-task-in-the-repo ')
  await msgB.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__sends.at(-1)?.sessions)).toEqual([repoSession.id])
  await expect(second.locator('.ct-owner .ct-bubble').last()).toContainText('compare with @Sibling-task-in-the-repo')

  // 2. A scratch session from the start page, with two files picked there: the strip shows under the box, the first message carries them.
  await openComposer(page)
  await ncs.getByRole('button', { name: /^Project:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'No Repo' }).click()
  await ncs.getByTestId('ncs-file-input').setInputFiles([{ name: 'blue.png', mimeType: 'image/png', buffer: png(48, [40, 90, 220]) }, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('start page notes') }])
  const strip = ncs.getByTestId('ct-attach-strip')
  await expect(strip.getByTestId('ct-attach')).toHaveCount(2)
  await expect(strip.getByRole('button', { name: 'Remove blue.png' })).toBeVisible({ timeout: 15_000 })
  mkdirSync(shotPath('fix-coding-leftovers'), { recursive: true })
  await page.screenshot({ path: shotPath('fix-coding-leftovers', `start-attach-${tag}.png`) })
  await box.fill('Scratch idea with files'); await box.press('Enter')
  const sent = (await page.evaluate(() => (window as any).__starts)).at(-1)
  expect(sent.attachments).toHaveLength(2); expect(sent.stage).toMatch(/^st-[0-9a-f]{24}$/)
  const find = async () => (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.title === 'Scratch idea with files')
  await expect.poll(async () => !!(await find()), { timeout: 20_000 }).toBe(true)
  const scratch = await find()
  expect(scratch.scratch).toBe(true)
  const tab2 = front()
  await expect(tab2.locator('.ct-title')).toHaveText('Scratch idea with files')
  await expect(tab2.getByTestId('ct-thumb')).toBeVisible({ timeout: 30_000 }) // the first message's refs, fetched from the session's own folder (the staged files moved there)
  await expect(tab2.getByTestId('ct-sent-file')).toContainText('notes.txt')
  const events = await call(env, 'GET', `/api/claude-code/sessions/${scratch.id}/events`)
  expect(events.some((e: any) => e.attachments?.length === 2)).toBe(true)
  await expect(ncs.getByTestId('ct-attach-strip')).toHaveCount(0) // cleared once started

  // 3. The scratch session lists /project and /discard; /project my-app opens the dialog named my-app; /discard asks first.
  const msg2 = tab2.getByLabel('Message to the session')
  await msg2.fill('/')
  await expect(page.getByTestId('ct-slash')).toContainText('/project')
  await expect(page.getByTestId('ct-slash')).toContainText('/discard')
  await page.screenshot({ path: shotPath('fix-coding-leftovers', `scratch-commands-${tag}.png`) })
  await msg2.fill('/project my-app'); await msg2.press('Enter')
  const dlg = page.getByRole('dialog', { name: 'Turn into project' })
  await expect(dlg).toBeVisible()
  await expect(dlg.getByLabel('Project folder name')).toHaveValue('my-app')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await msg2.fill('/discard'); await msg2.press('Enter')
  const del = page.getByRole('dialog', { name: 'Delete scratch folder' })
  await expect(del).toBeVisible()
  await expect(del).toContainText('cannot be undone')
  await del.getByRole('button', { name: 'Cancel' }).click()

  for (const x of await call(env, 'GET', '/api/claude-code/sessions')) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
})
