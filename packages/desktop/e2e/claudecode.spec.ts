import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './fixtures'

/** Claude Code app: no repo yet, so New session asks for a folder; the native dialog is stubbed and the SDK is the GROKBOT_FAKE_PROVIDER stub. */
test('claude code: Choose folder saves the repo and starts the session', async ({ page, env }) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'cc-e2e-')))
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repo })
  git('init', '-q', '-b', 'main')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return r.json() as Promise<any>
  }
  try {
    await api('PUT', '/api/claude-code/config', { ...(await api('GET', '/api/claude-code/config')), repos: [] })
    await env.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as never }, repo)
    await page.reload()
    await page.locator('.rail').getByRole('button', { name: 'Apps', exact: true }).click()
    await page.getByRole('button', { name: /Claude Code/ }).first().click()
    await page.getByRole('button', { name: 'New session', exact: true }).first().click()
    const dlg = page.getByRole('dialog')
    await expect(dlg.getByRole('group', { name: 'Choose a repo folder' })).toBeVisible()
    await dlg.getByLabel('Prompt').fill('Say hello from e2e')
    await dlg.getByRole('button', { name: 'Choose folder…' }).click()
    const low = page.getByRole('dialog', { name: 'Low memory' }) // a busy machine asks before starting
    await low.getByRole('button', { name: 'Start anyway' }).click({ timeout: 3000 }).catch(() => {})
    await expect.poll(async () => (await api('GET', '/api/claude-code/sessions')).length).toBe(1)
    await expect(dlg).toBeHidden()
    await expect(page.getByText('Say hello from e2e').first()).toBeVisible() // the session page opened beside the chat
    const cfg = await api('GET', '/api/claude-code/config')
    expect(cfg.repos.map((r: { path: string }) => r.path)).toEqual([repo])
    const sessions = await api('GET', '/api/claude-code/sessions')
    expect(sessions.length).toBe(1)
    expect(sessions[0].repoId).toBe(cfg.repos[0].id)
    for (const s of sessions) await api('POST', `/api/claude-code/sessions/${s.id}/stop`)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
