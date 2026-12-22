import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { expect, openBotChat, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// Real server and routes, fake engine (BOATHOUSE_FAKE_PROVIDER): uploads, the caps, the @file list, /goal and the engine's own `active_goal` report are the production paths.
// The fake engine echoes what it was sent ("Fake session got: ... [attached: image]"), which is how the test sees that the blocks reached it.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/feat-tab-attach-goal'
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-att-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
/** A real, decodable PNG: a solid colour, `n` pixels square. */
const png = (n: number, [r, g, b]: number[]): Buffer => {
  const chunk = (t: string, d: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: n }, () => [r, g, b]).flat())])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: n }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}

test('coding tab: attach by picking, pasting and dropping, thumbnails in the transcript, @file, and a pinned /goal', async ({ page, env }, info) => {
  test.setTimeout(180_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'status of 400' }) // the two refused uploads below are the point: the browser logs every 4xx fetch
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })
  mkdirSync(SHOTS, { recursive: true })
  const repo = mkRepo('att-repo')
  writeFileSync(join(repo, 'a.ts'), 'export const answer = 42\n'); writeFileSync(join(repo, '.env'), 'TOKEN=sekrit-value\n'); writeFileSync(join(repo, 'README.md'), '# att\n')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  writeFileSync(env.fakeScript, JSON.stringify({ go: { match: 'zz-att', tool: 'code', input: { action: 'start', repo: 'att-repo', prompt: 'Look at the files', title: 'Attach test', worktree: 'none' } } }))
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = shownChat(page).box
  await box.fill('zz-att'); await box.press('Enter')
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const approveChat = async () => { const b = page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  await expect.poll(async () => { await approveChat(); return (await sessions()).some((s) => s.title === 'Attach test') }, { timeout: 30_000 }).toBe(true)
  await openSessionTab(page, (await sessions()).find((x) => x.title === 'Attach test').id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  const take = tab.getByRole('button', { name: 'Take over' })
  if (await take.isVisible().catch(() => false)) await take.click() // while the owner/Bot split still exists
  const msg = tab.getByLabel('Message to the session')
  await expect(msg).toBeEnabled()
  const log = tab.locator('.ct-scroll')
  const steer = () => msg.press('ControlOrMeta+Enter') // the brief's turn is still open: steering ends it and the message is answered

  // Pick a picture: a chip with a thumbnail, removable; send it with words, and the engine got an image block.
  await tab.getByTestId('ct-file-input').setInputFiles({ name: 'blue.png', mimeType: 'image/png', buffer: png(64, [40, 90, 220]) })
  const chip = tab.getByTestId('ct-attach')
  await expect(chip).toHaveCount(1)
  await expect(chip.locator('img')).toBeVisible()
  await expect(chip.getByRole('button', { name: 'Remove blue.png' })).toBeVisible()
  await msg.fill('describe this picture')
  await shot('picked')
  await steer()
  await expect(tab.getByTestId('ct-attach')).toHaveCount(0) // sent: the strip is empty again
  await expect(log).toContainText('Fake session got: describe this picture', { timeout: 15_000 })
  await expect(log).toContainText('[attached: image]')
  const thumb = log.getByTestId('ct-thumb')
  await expect(thumb).toBeVisible({ timeout: 10_000 })
  expect(await thumb.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(64) // the real bytes came back from the session's attachment route
  await shot('thumbnail-in-transcript')

  // Paste and drop add files too.
  const synth = (kind: 'paste' | 'drop') => tab.getByTestId('ct-composer').evaluate((el, k) => {
    const dt = new DataTransfer()
    dt.items.add(new File(['hello from a file\n'], 'notes.txt', { type: 'text/plain' }))
    const ta = el.querySelector('textarea')!
    if (k === 'paste') ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    else el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, kind)
  await synth('paste')
  await expect(tab.getByTestId('ct-attach')).toHaveCount(1)
  await tab.getByRole('button', { name: 'Remove notes.txt' }).click()
  await expect(tab.getByTestId('ct-attach')).toHaveCount(0)
  await synth('drop')
  await expect(tab.getByTestId('ct-attach').filter({ hasText: 'notes.txt' })).toHaveCount(1)
  await msg.fill('read the file')
  await tab.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(log).toContainText('hello from a file', { timeout: 15_000 })
  await expect(log.getByTestId('ct-sent-file')).toContainText('notes.txt')

  // Limits and types are the server's call and are said in plain words; nothing half-attached is left behind.
  await tab.getByTestId('ct-file-input').setInputFiles({ name: 'huge.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(11 * 1024 * 1024, 65) })
  await expect(tab.getByTestId('ct-attach-notice')).toContainText('at most 1 MB') // 11 MB of text: under what a message carries (20 MB), over what is put in the prompt as text
  await tab.getByTestId('ct-file-input').setInputFiles({ name: 'tool.png', mimeType: 'image/png', buffer: Buffer.from('MZ\x90\0\x03\0\0\0') })
  await expect(tab.getByTestId('ct-attach-notice')).toContainText("can't be attached")
  await expect(tab.getByTestId('ct-attach')).toHaveCount(0)
  await tab.getByTestId('ct-file-input').setInputFiles({ name: 'cat.png', mimeType: 'image/png', buffer: Buffer.concat([png(8, [1, 2, 3]), Buffer.from('<script>alert(1)</script>')]) })
  await expect(tab.getByTestId('ct-attach-notice')).toContainText('damaged or mixes two formats')
  await shot('refused')

  // @file: a searchable list of the worktree's files, secrets never in it; Enter inserts the mention, and the engine gets the file.
  await msg.fill('look at @')
  const files = tab.getByTestId('ct-files')
  await expect(files).toBeVisible()
  await expect(files).toContainText('a.ts')
  await expect(files).toContainText('README.md')
  await expect(files).not.toContainText('.env')
  await msg.fill('look at @a.t')
  await expect(files.getByRole('option')).toHaveCount(1)
  await shot('at-file-list')
  await msg.press('Enter')
  await expect(msg).toHaveValue('look at @a.ts ')
  await msg.type('now')
  await tab.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(log).toContainText('export const answer = 42', { timeout: 15_000 })
  await msg.fill('and @.env')
  await expect(files).toContainText('Nothing matches')
  await expect(files).not.toContainText('sekrit')
  await msg.press('Escape'); await msg.fill('')

  // / lists only this engine's commands; /goal pins the goal in the header, shown as the engine's own, and clears.
  await msg.fill('/')
  const slash = tab.getByTestId('ct-slash')
  await expect(slash.getByRole('option').nth(0)).toHaveText(/\/goal/); await expect(slash.getByRole('option').nth(1)).toHaveText(/\/compact/) // the engine's own commands come first (Claude Code has both; other engines list only /goal, unit-tested), then Tabs' /clear /stop /diff /files /commit /pr
  await msg.fill('/go')
  await expect(slash.getByRole('option')).toHaveCount(1)
  await msg.press('Tab')
  await expect(msg).toHaveValue('/goal ')
  await msg.type('every test passes')
  await tab.getByRole('button', { name: /^(Send|Queue|Steer)\b/ }).first().click()
  const goal = tab.getByTestId('ct-goal')
  await expect(goal).toContainText('every test passes', { timeout: 15_000 })
  await expect(goal).toContainText('the agent checks it')
  await expect(msg).toHaveValue('') // it went to the goal route, not out as a message
  await shot('goal-pinned')
  await goal.getByRole('button', { name: 'Clear the goal' }).click()
  await expect(goal).toHaveCount(0, { timeout: 15_000 })
  await msg.fill('/goal'); await tab.getByRole('button', { name: /^(Send|Queue|Steer)\b/ }).first().click()
  await expect(tab.getByTestId('ct-attach-notice')).toContainText('Say what done looks like')

  // Layout: nothing overflows, also squeezed to 320px.
  const overflow = () => tab.evaluate((el) => { const bad: string[] = []; el.querySelectorAll('*').forEach((n) => { const e = n as HTMLElement; if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0) bad.push(`${e.className}`) }); return { root: el.scrollWidth - el.clientWidth, bad } })
  await tab.getByTestId('ct-file-input').setInputFiles({ name: 'a-very-long-file-name-that-keeps-going-and-going-and-going.png', mimeType: 'image/png', buffer: png(16, [200, 80, 80]) })
  await expect(tab.getByTestId('ct-attach')).toHaveCount(1)
  await tab.evaluate((el) => { el.style.width = '320px'; el.style.flex = 'none' })
  const o = await overflow()
  expect(o.root).toBeLessThanOrEqual(0)
  expect(o.bad).toEqual([])
  await shot('narrow')
  for (const x of await sessions()) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
})
