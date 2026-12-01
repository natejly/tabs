import { expect, test } from '../fixtures'
import { openLibraryTab } from '../library'

const BOT = 'Bot 01'
type Env = { url: string; token: string }
async function api(env: Env, method: string, path: string, body?: unknown) {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('Library: one always-open folder tree, no folder cards, empty runs folders hidden', async ({ page, env }) => {
  const id = ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === BOT)!.id
  await api(env, 'POST', '/api/files/folder', { agentId: id, path: 'runs/run-empty' })
  await api(env, 'POST', '/api/files/folder', { agentId: id, path: 'notes/deep' })
  await openLibraryTab(page, BOT)
  const main = page.getByRole('region', { name: 'Library files' })
  const tree = main.getByRole('tree')
  await expect(tree).toContainText('notes')
  await expect(tree).toContainText('deep') // nested folder is open without a click
  await expect(tree).not.toContainText('run-empty')
  await expect(main.getByRole('list', { name: 'Empty folders' })).toHaveCount(0)
  await expect(main.getByText('Folders', { exact: true })).toHaveCount(0)
  // empty folder: the visible ✕ removes it without a prompt
  await tree.getByRole('button', { name: 'Remove folder notes/deep' }).click({ force: true })
  await expect(tree).not.toContainText('deep')
})
