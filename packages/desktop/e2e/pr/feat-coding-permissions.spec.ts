import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotsDir } from '../shots'
import { openSessions, openSessionTab } from '../stage'

/** While a turn runs, ⌘/Ctrl+Enter holds the message for later; a second one on the empty box sends it now. */
const sendNow = async (msg: import('@playwright/test').Locator) => {
  await msg.press('ControlOrMeta+Enter')
  if (await msg.page().getByTestId('ct-send-now').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await msg.press('ControlOrMeta+Enter')
}

// One set of permission names, a default the owner sets once (Full access behind one confirm), and a typed reply that declines a waiting approval. Real routes, fake engine.
test.use({ keys: false })
const SHOTS = shotsDir('coding-permissions')
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const mkRepo = () => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-perm-')), 'perm-repo'); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}

test('set Full access as the default, then steer one session down and decline a card by typing', async ({ page, env }, info) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })
  const repoId = (await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo() })).repoId

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Claude Code/ }).click()
  const sel = page.getByRole('combobox', { name: 'Permissions for new coding sessions' })
  await expect(sel).toHaveText('Not set')
  await sel.scrollIntoViewIfNeeded()
  await sel.click()
  await page.getByRole('option', { name: 'Full access' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Make Full access the default?' })
  await expect(confirm).toContainText('without asking you')
  await shot('1-confirm')
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(sel).toHaveText('Not set')
  await sel.click()
  await page.getByRole('option', { name: 'Full access' }).click()
  await confirm.getByRole('button', { name: 'Use Full access' }).click()
  await expect(sel).toHaveText('Full access')
  await shot('2-setting')

  try {
    // no mode sent: the server applies the default
    const made = await call(env, 'POST', '/api/claude-code/sessions', { repoId, engine: 'claude-code', prompt: 'look around', workspace: 'current' })
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail .rail-bot').nth(1).click()
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await openSessions(page)
    await expect(page.getByTestId('ncs').getByRole('button', { name: 'Mode: Full access' })).toBeVisible()
    await openSessionTab(page, made.id)
    const tab = page.getByTestId('code-session')
    const perm = tab.locator('.ct-composer .cshell-perm')
    await expect(perm).toContainText('Full access')
    await expect(perm).toHaveClass(/full/)
    await perm.click()
    await expect(page.getByRole('menu', { name: 'Permissions' }).getByRole('menuitemcheckbox')).toHaveText([/^Supervised/, /^Auto-accept edits/, /^Auto/, /^Full access/])
    await shot('3-menu')
    await page.getByRole('menuitemcheckbox', { name: /^Supervised/ }).click()
    await expect(perm).toContainText('Supervised')

    const msg = tab.getByLabel('Message to the session')
    await msg.fill('this needs approval')
    await sendNow(msg)
    const ask = tab.locator('.approval.pending')
    await expect(ask).toBeVisible({ timeout: 30_000 })
    await expect(msg).toHaveAttribute('placeholder', 'Enter declines and replies')
    await shot('4-waiting')
    await msg.fill('leave that file alone')
    await msg.press('Enter')
    await expect(ask).toHaveCount(0, { timeout: 20_000 })
    await expect(tab.locator('.ct-scroll')).toContainText('leave that file alone')
    await shot('5-declined')
    await call(env, 'POST', `/api/claude-code/sessions/${made.id}/stop`).catch(() => undefined)
  } finally {
    await call(env, 'PUT', '/api/claude-code/permission-default', { mode: null }) // the test server is shared
  }
})

// Stubbed reads: a parent whose delegated helper waits on an approval. The card is the helper's own, answered by the owner from the parent.
test('a helper that needs an approval shows it in the parent conversation', async ({ page, env }, info) => {
  await page.evaluate(({ agentId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'user', origin: 'user', bots: [], files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now, startedAt: now, state: 'running', live: true }
    const parent = { ...base, id: 's-par', title: 'Parent work', phase: 'running' }
    const helper = { ...base, id: 's-help', title: 'Check the docs', phase: 'needs_you', delegatedBy: 's-par', waiting: { kind: 'approval', approvalId: 'ap1', toolName: 'Bash' } }
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === '/api/claude-code/sessions') return json([parent])
      if (p === '/api/claude-code/sessions/s-par') return json(parent)
      if (p === '/api/claude-code/sessions/s-help') return json(helper)
      if (p === '/api/claude-code/sessions/s-par/lineage') return json({ items: [{ id: 's-help', agentId, title: 'Check the docs', relation: 'Helper', phase: 'needs_you' }] })
      if (p === '/api/claude-code/sessions/s-help/approval') return json({ kind: 'approval', approvalId: 'ap1', status: 'pending', title: 'Run a command', summary: 'The helper wants to run a command', toolName: 'Bash', command: 'ls docs' })
      if (p === '/api/claude-code/sessions/s-par/events/stream') return new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
      if (p === '/api/claude-code/sessions/s-par/events') return json([])
      if (p === '/api/claude-code/sessions/s-par/rewind-points') return json({ points: [] })
      if (p.startsWith('/api/claude-code/sessions/s-par/')) return json(null)
      return orig(input, init)
    }
  }, { agentId: env.throwaway })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-par"]').click()
  const card = page.getByTestId('code-session').getByTestId('ct-helper-ask')
  await expect(card).toContainText('Helper needs you')
  await expect(card).toContainText('Check the docs')
  await expect(card).toContainText('ls docs')
  await expect(card.getByRole('button', { name: /^Approve/ }).first()).toBeEnabled()
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: `${SHOTS}/6-helper-${info.project.name}.png` })
})
