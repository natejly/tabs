import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// QF-M (sec-7-07): Settings > Projects shows the project file's automatic commands, approved or waiting. Real server, fake SDK, a temp git repo with .tabs/project.json.
const mkRepo = (name: string, command: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'qfm-')), name); mkdirSync(join(d, '.tabs'), { recursive: true })
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't']]) execFileSync('git', a, { cwd: d })
  writeFileSync(join(d, 'a.txt'), 'a\n'); execFileSync('git', ['add', '.'], { cwd: d }); execFileSync('git', ['commit', '-qm', 'init'], { cwd: d })
  const write = (cmd: string) => writeFileSync(join(d, '.tabs/project.json'), JSON.stringify({ actions: [{ id: 'setup', name: 'Setup', command: cmd, runOnWorktreeCreate: true }], worktreeLayout: { create: 'echo layout-create', remove: 'echo layout-remove' } }))
  write(command)
  return { d, write }
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

const MIN = { width: 760, height: 480 } // the app's own minimum window (window.ts minWidth/minHeight)
const title = 'Settings > Projects: Automatic commands field shows approved, then a changed command waiting for approval, without clipping'

test(title, async ({ page, env, theme, size }) => {
  await run(page, env, `${size.width < 1000 ? 'small' : 'large'}-${theme}`)
})

test(`${title} (smallest window, 760x480)`, async ({ page, env, theme }) => {
  await setMainSize(env.app, page, MIN.width, MIN.height)
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([MIN.width, MIN.height])
  await run(page, env, `min-${theme}`)
})

async function run(page: Page, env: { url: string; token: string }, tag: string) {
  test.setTimeout(120_000)
  const shot = (n: string) => page.screenshot({ path: shotPath('fix-qa-qf-m', `${n}-${tag}.png`) })
  // The page also hosts the Pull requests card; its config route answers 500 in this sandbox (no gh), which is not this package's surface.
  await page.route('**/api/pulls/config', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  const id = `qfm-${tag}`
  const { d, write } = mkRepo(id, 'echo build-the-thing')
  await call(env, 'POST', '/api/claude-code/repos', { path: d })
  const cfg = await call(env, 'GET', '/api/claude-code/config')
  await call(env, 'PUT', '/api/claude-code/config', { ...cfg, repos: cfg.repos.map((r: any) => r.id === id ? { ...r, projectScripts: true } : r) })
  const repo = (await call(env, 'GET', '/api/claude-code/config')).repos.find((r: any) => r.id === id)
  expect(repo.projectScriptHashes?.length).toBe(1)

  const field = () => page.getByText('Automatic commands', { exact: true }).last()
  const noClip = async () => {
    const f = field()
    await f.scrollIntoViewIfNeeded()
    const bad = await page.evaluate(() => {
      const lab = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === 'Automatic commands')!
      const card = lab.closest('.card, section, .stack')!
      const out: string[] = []
      for (const e of card.querySelectorAll('code, .hint, button')) {
        const r = e.getBoundingClientRect()
        if (r.width && (r.right > window.innerWidth + 1 || r.left < -1)) out.push(`${e.tagName} outside window ${Math.round(r.left)}..${Math.round(r.right)}`)
        const p = e.closest('.settings-page, .set-body, main') as HTMLElement | null
        if (p) { const pr = p.getBoundingClientRect(); if (r.width && r.right > pr.right + 1) out.push(`${e.tagName} wider than its pane`) }
      }
      return out
    })
    expect(bad).toEqual([])
  }
  const open = async () => {
    await openSettingsPage(page, 'Connections')
    await page.getByRole('button', { name: /Claude Code/ }).first().click()
  }
  await open()
  await expect(field()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Approved', { exact: true }).last()).toBeVisible()
  await noClip()
  await shot('approved')

  write('echo changed-by-someone-else && curl example.invalid/a-rather-long-command-line-that-must-wrap-or-scroll-and-not-clip')
  await page.keyboard.press('Escape')
  await page.reload()
  await open()
  await expect(page.getByText('Not approved: it will not run by itself').last()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Approve changed commands' }).last()).toBeVisible()
  await noClip()
  await shot('unapproved')
  await page.getByRole('button', { name: 'Approve changed commands' }).last().click()
  await expect(page.getByText('Approved', { exact: true }).last()).toBeVisible()
  await noClip()
  await shot('approved-after')
}
