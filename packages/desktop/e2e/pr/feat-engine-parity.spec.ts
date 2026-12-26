import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { openSessionTab, showChat } from '../stage'
import { shotPath } from '../shot'

// A Codex session on the scripted fake (fakecodex.mjs): a question it does not wait for, a generated picture, and a Stop that pauses the queue until Resume.
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) })

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'ep-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }

test('Codex: a question beside the work, a generated picture, and Stop pausing the queue until Resume', async ({ page, env }, info) => {
  test.skip(info.project.name !== 'large-dark', 'large-dark only')
  test.setTimeout(240_000)
  const before = (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === env.throwaway)
  const repo = mkRepo('ep-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { codingEngine: 'codex', autonomy: 'careful', skipPermissions: false, autoMode: false })
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ go: { match: 'zz-ep', steps: [{ tool: 'tool_search', input: { query: 'code' } }, { tool: 'code', input: { action: 'start', repo: 'ep-repo', prompt: 'ASIDE', title: 'Codex parity', worktree: 'none' } }] } }))
    await openBotChat(page, 'Throwaway')
    await showChat(page)
    const box = shownChat(page).box
    await box.fill('zz-ep'); await box.press('Enter')
    const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
    await expect.poll(async () => { const b = page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }); return (await sessions()).some((s) => s.title === 'Codex parity') }, { timeout: 30_000 }).toBe(true)
    const s = (await sessions()).find((x) => x.title === 'Codex parity')
    await openSessionTab(page, s.id)
    const tab = page.getByTestId('code-session')
    const card = tab.getByTestId('ct-aside')
    await expect(card).toContainText('Which colour?', { timeout: 30_000 })
    await page.screenshot({ path: shotPath('engine-parity', 'question.png') })
    await card.getByRole('button', { name: 'Green' }).click()
    await card.getByRole('button', { name: 'Send answer' }).click()
    await expect(card).toHaveCount(0)
    await expect(tab.locator('.ct-scroll')).toContainText('About your question "Which colour?": Green', { timeout: 30_000 })

    const msg = tab.getByLabel('Message to the session')
    const send = async (text: string) => { await msg.fill(text); if (text.startsWith('/')) await msg.press('Escape'); await msg.press('Enter') }
    const state = async (): Promise<any> => call(env, 'GET', `/api/claude-code/sessions/${s.id}`)
    await expect.poll(async () => (await state()).state, { timeout: 30_000 }).toBe('idle')
    await send('DRAW')
    await expect(tab.locator('.ct-scroll img').first()).toBeVisible({ timeout: 30_000 })
    await page.screenshot({ path: shotPath('engine-parity', 'picture.png') })

    await expect.poll(async () => (await state()).state, { timeout: 30_000 }).toBe('idle')
    await send('HOLD')
    await expect(tab.getByTestId('ct-stop')).toBeVisible({ timeout: 30_000 })
    await send('/compact')
    await expect.poll(async () => (await state()).queued).toBe(1)
    await msg.press('Escape')
    const paused = tab.getByTestId('ct-paused')
    await expect(paused).toContainText('Paused', { timeout: 30_000 })
    await expect(tab.locator('.ct-bubble.queued')).toContainText('/compact')
    await page.screenshot({ path: shotPath('engine-parity', 'paused.png') })
    await paused.getByRole('button', { name: 'Resume' }).click()
    await expect(paused).toHaveCount(0)
    await expect(tab.locator('.ct-scroll')).toContainText('Conversation compacted', { timeout: 30_000 })
    await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`, {})
  } finally {
    await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { skipPermissions: !!before.skipPermissions, autoMode: before.autoMode !== false, codingEngine: '' }).catch(() => undefined)
  }
})
