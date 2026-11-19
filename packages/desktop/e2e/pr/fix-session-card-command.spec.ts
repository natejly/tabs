import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// The chat session card answers the same ask as the tab, so it offers Approve only when the whole command is on it. Transcript and session are STUBBED at fetch.
const card = (agentId: string, waiting: Record<string, unknown>) => ({ sessionId: 's1', title: 'Card cmd', repo: 'repo', state: 'waiting', live: true, phase: 'needs_you', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: Date.now() - 1000, waiting: { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', ...waiting }, _a: agentId })

async function load(page: any, env: any, waiting: Record<string, unknown>) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, data }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input: any, init?: any) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'sc-1', agentId, sessionId, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Card cmd"', data } }] })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, data: card(env.throwaway, waiting) })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await showChat(page)
  return page.locator('.wg').filter({ hasText: 'Card cmd' })
}

test('a short plain command: Approve and Deny, the command is on the card', async ({ page, env }) => {
  const c = await load(page, env, { detail: 'In /repo\nnpm test' })
  await expect(c.getByRole('button', { name: 'Approve', exact: true })).toBeVisible()
  await expect(c).toContainText('npm test')
})

test('a long command (cut by the server) has no Approve on the chat card: Open leads and says why', async ({ page, env }) => {
  const c = await load(page, env, { detail: `echo ok ${'x'.repeat(980)}`, detailCut: true })
  await expect(c.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  await expect(c.getByRole('button', { name: 'Open', exact: true })).toBeVisible()
  await expect(c.getByRole('button', { name: 'Deny', exact: true })).toBeVisible()
  await expect(c.getByRole('note')).toContainText('Open the session')
})

test('hidden characters in the command: no Approve, and they are shown as marks', async ({ page, env }) => {
  const c = await load(page, env, { detail: 'echo ok \u202e; rm -rf x' })
  await expect(c.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  await expect(c).toContainText('‹U+202E›')
})

test('a homoglyph (Cyrillic i) or a combining mark: no Approve either, plain ASCII only', async ({ page, env }) => {
  const c = await load(page, env, { detail: 'git clone https://іgithub.com/x' })
  await expect(c.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  await expect(c.getByRole('note')).toContainText('Open the session')
})
