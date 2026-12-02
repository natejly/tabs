import { expect, test } from '../fixtures'
import type { Locator, Page } from '@playwright/test'
import { openSessions, setLayout } from '../stage'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// T3-style diff: file tree, stacked/split, syntax colours, per-file collapse. The session and its routes are STUBBED at fetch (same technique as feat-code-diff-v2: Electron file:// fetches
// are invisible to page.route, so an init script driven by localStorage answers them). The patches are real unified diffs of a small fixture repo.
const NOW = () => Date.now()
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/diff-shots'
const hdr = (f: string, extra = '') => `diff --git a/${f} b/${f}\n${extra}index 1..2 100644\n--- a/${f}\n+++ b/${f}\n`
const PAGE_TS = hdr('src/list/page.ts') + [
  '@@ -1,6 +1,8 @@',
  ' import { load } from "./load"',
  ' ',
  '-export function page(items: string[], n: number) {',
  '-  // first page only',
  '-  return items.slice(0, 10)',
  '+export function page(items: string[], n: number, size = 20) {',
  '+  // one page of `size` items',
  '+  const start = n * size',
  '+  return items.slice(start, start + size)',
  ' }',
  ' export const FIRST = 0',
  '',
].join('\n')
const LIST_CSS = hdr('src/list/list.css') + '@@ -1,3 +1,4 @@\n .row {\n-  color: #070;\n+  color: #0a7;\n+  padding: 4px 8px;\n }\n'
const USE_PAGE = 'diff --git a/src/list/usePage.ts b/src/list/usePage.ts\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/src/list/usePage.ts\n@@ -0,0 +1,3 @@\n+import { useState } from "react"\n+\n+export const usePage = () => useState(0)\n'
const OLD_MD = 'diff --git a/docs/old-notes.md b/docs/old-notes.md\ndeleted file mode 100644\nindex 1111111..0000000\n--- a/docs/old-notes.md\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-# Notes\n-Nothing to see\n'
const README = hdr('README.md') + '@@ -1,2 +1,2 @@\n-# List\n+# List v2\n Paged.\n'
const BRANCH = {
  base: 'origin/main',
  files: [
    { path: 'src/list/page.ts', status: 'M', patch: PAGE_TS },
    { path: 'src/list/list.css', status: 'M', patch: LIST_CSS },
    { path: 'src/list/usePage.ts', status: 'A', patch: USE_PAGE },
    { path: 'docs/old-notes.md', status: 'D', patch: OLD_MD },
    { path: 'README.md', status: 'M', patch: README },
  ],
}
const sfx = (size: { width: number }) => (size.width < 1000 ? '-small' : '')
const snap = async (l: Locator | Page, name: string, theme: string, size: { width: number }) => { await (l as Locator).screenshot({ path: `${SHOTS}/${name}-${theme}${sfx(size)}.png` }) }
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const mkRepo = () => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-t3d-')), 'list-app'); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}

// A real session on the throwaway server (fake provider, real fixture repo); only the diff route answers with the fixture patches above.
async function open(page: Page, env: { url: string; token: string }) {
  await fetch(`${env.url}/api/claude-code/repos`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ path: mkRepo() }) })
  await page.addInitScript(({ engines, branch }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url, location.href).pathname
      if (p === '/api/claude-code/start-engines') return json({ engines })
      if (/^\/api\/claude-code\/sessions\/[^/]+\/diff$/.test(p)) return json(branch)
      return orig(input, init)
    }
  }, { engines: ENGINES, branch: BRANCH })
  await page.evaluate(() => { try { localStorage.removeItem('boathouse.diff.layout'); localStorage.removeItem('boathouse.diff.tree'); localStorage.removeItem('boathouse.newtab.coding') } catch { /* */ } })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  const box = page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })
  await box.fill('Page the list')
  await box.press('Enter')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(1)
  await page.getByTestId('code-session').getByRole('button', { name: 'Diff', exact: true }).click()
  const panel = page.getByTestId('code-view-diff')
  await expect(panel).toBeVisible()
  return panel
}

test.afterEach(async ({ page }) => {
  await page.evaluate(() => { try { localStorage.removeItem('boathouse.diff.layout'); localStorage.removeItem('boathouse.diff.tree') } catch { /* */ } }).catch(() => {})
})
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 409' }) }) // sessions start in the project checkout (#1156): the checkpoints route says there is no worktree of its own

test.use({ keys: false })
test('the diff shows a file tree, stacked and split layouts, colours and per-file collapse', async ({ page, env, theme, size }) => {
  const panel = await open(page, env)
  const diff = panel.getByLabel('Diff')
  await expect(diff.getByTestId('cd-summary')).toHaveAttribute('title', /^5 files.* against origin\/main$/) // the base is in the summary's tooltip now

  // Tree: folders first, single-child folders joined, per-file counts.
  const tree = panel.getByRole('navigation', { name: 'Changed files' })
  await expect(tree).toContainText('src/list')
  await expect(tree.getByRole('button', { name: /page\.ts/ })).toContainText('+4')

  // Syntax colours land in the stacked patch (the grammar chunk loads lazily).
  const file = (p: string) => panel.locator(`.cd-file[data-path="${p}"]`)
  await expect(file('src/list/page.ts').locator('.hljs-keyword').first()).toBeVisible()
  await expect(panel.locator('.cd-split')).toHaveCount(0)
  await snap(panel, 'stacked', theme, size)

  // Split: old on the left, new on the right; the choice is remembered. A narrow pane cannot hold two columns, so Split is disabled there (#1174, #1178).
  const splitRadio = panel.getByRole('radio', { name: 'Split', exact: true })
  if (size.width < 1000) await expect(splitRadio).toHaveAttribute('aria-disabled', 'true')
  else {
    await setLayout(page, 'full') // beside the chat the diff pane is under SPLIT_MIN (640px): Full gives it the room
    await splitRadio.click()
    const row = file('src/list/page.ts').locator('.cd-srow').filter({ hasText: 'size = 20' })
    await expect(row.locator('.cd-cell').first()).toHaveClass(/del/)
    await expect(row.locator('.cd-cell').nth(1)).toHaveClass(/add/)
    await snap(panel, 'split', theme, size)
    expect(await page.evaluate(() => localStorage.getItem('boathouse.diff.layout'))).toBe('split')
    await panel.getByRole('radio', { name: 'Stacked', exact: true }).click() // Split hides the file tree, and the tree steps below need it
  }

  // Per-file collapse, Collapse all / Expand all, and the tree opens a collapsed file.
  const head = file('src/list/page.ts').locator('.cd-head')
  await head.click()
  await expect(file('src/list/page.ts').locator('.cd-patch')).toHaveCount(0)
  await head.click()
  await expect(file('src/list/page.ts').locator('.cd-patch')).toBeVisible()
  await panel.getByRole('button', { name: 'Collapse all' }).click()
  await expect(panel.locator('.cd-patch')).toHaveCount(0)
  await snap(panel, 'collapsed', theme, size)
  await tree.getByRole('button', { name: /usePage\.ts/ }).click()
  await expect(file('src/list/usePage.ts').locator('.cd-patch')).toBeVisible()
  await panel.getByRole('button', { name: 'Collapse all' }).click()
  await panel.getByRole('button', { name: 'Expand all' }).click()
  await expect(panel.locator('.cd-patch')).toHaveCount(5)
  await snap(panel, 'expanded', theme, size)

  // The tree hides; stacked comes back; the scopes still switch.
  await panel.getByRole('button', { name: 'Hide file tree' }).click()
  await expect(tree).toHaveCount(0)
  await panel.getByRole('radio', { name: 'Stacked', exact: true }).click()
  await expect(panel.locator('.cd-split')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Show file tree' }).click()
  await expect(tree).toBeVisible()
  await panel.getByRole('radio', { name: 'Commits', exact: true }).click()
  await panel.getByRole('radio', { name: 'Branch', exact: true }).click()
  await expect(diff.getByTestId('cd-summary')).toHaveAttribute('title', /^5 files.* against origin\/main$/) // the base is in the summary's tooltip now
})
