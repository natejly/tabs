import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessionTab, showChat } from '../stage'

test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) })

const mkRepo = () => { const d = join(mkdtempSync(join(tmpdir(), 'cc-box-')), 'box-repo'); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('the coding message box: suggestion, recall, large paste, file preview, length limit, mic and prompt link', async ({ page, env }) => {
  test.setTimeout(240_000)
  await call(env, 'PUT', '/api/settings', { codeSuggestPrompt: true })
  const started = await call(env, 'POST', '/api/claude-code/sessions', { path: mkRepo(), engine: 'claude-code', prompt: 'Make a chart', workspace: 'current' })
  await showChat(page)
  await openSessionTab(page, started.id as string)
  const tab = page.getByTestId('code-session')
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  const msg = tab.getByLabel('Message to the session')
  await msg.fill('list the files')
  await msg.press('Enter')
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session got: list the files', { timeout: 30_000 })

  // The suggested next prompt sits where the placeholder is; Tab takes it.
  await expect(msg).toHaveAttribute('placeholder', /Run the tests/, { timeout: 15_000 })
  await msg.press('Tab')
  await expect(msg).toHaveValue('Run the tests')
  await msg.fill('')
  await msg.press('Escape')
  await expect(msg).not.toHaveAttribute('placeholder', /Run the tests/)

  await msg.press('ArrowUp')
  await expect(msg).toHaveValue('list the files')
  await msg.press('ArrowDown')
  await expect(msg).toHaveValue('')

  // A long paste is attached, and its name opens a preview.
  await msg.evaluate((el) => { const d = new DataTransfer(); d.setData('text/plain', 'a long line of log\n'.repeat(2000)); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })
  const chip = tab.getByRole('button', { name: /^Preview / })
  await expect(chip).toBeVisible({ timeout: 15_000 })
  await expect(msg).toHaveValue('')
  await chip.click()
  const preview = page.getByTestId('ct-preview')
  await expect(preview).toContainText('a long line of log')
  await page.screenshot({ path: shotPath('feat-coding-composer', 'preview.png') })
  await page.keyboard.press('Escape')
  await expect(preview).toHaveCount(0)

  await msg.fill('x'.repeat(120_001))
  await expect(tab.getByTestId('ct-too-long')).toBeVisible()
  await expect(tab.getByRole('button', { name: /^(Send|Queue)/ }).last()).toBeDisabled()
  await msg.fill('')

  await expect(tab.getByTestId('copy-prompt-link').first()).toBeAttached()
  await expect(tab.locator('.dictate-mic')).toHaveCount(1) // the Bot box keeps none (feat-codex-auto-connect)
  await page.screenshot({ path: shotPath('feat-coding-composer', 'box.png') })
})
