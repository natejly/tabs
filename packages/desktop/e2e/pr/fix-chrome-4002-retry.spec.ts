import { _electron as electron } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'

const here = dirname(fileURLToPath(import.meta.url))
const desktopDir = join(here, '../..')
const repoControl = join(here, '../../../../clients/browser-extension/control.js')
const homeManifest = join(homedir(), 'Boathouse-extension', 'manifest.json')
const stat = () => (existsSync(homeManifest) ? statSync(homeManifest).mtimeMs : null)

test('the extension folder is copied under the data root on every launch, never to the home folder', async ({ env }, testInfo) => {
  test.skip(testInfo.project.name !== 'large-dark', 'launches a second Electron; one project is enough')
  const copied = join(env.root, 'data', 'Boathouse-extension')
  expect(existsSync(join(copied, 'manifest.json'))).toBe(true)
  expect(readFileSync(join(copied, 'control.js'))).toEqual(readFileSync(repoControl))

  writeFileSync(join(copied, 'control.js'), 'junk')
  const before = stat()
  const user = join(env.root, 'user2')
  mkdirSync(user, { recursive: true })
  const app2 = await electron.launch({
    args: [desktopDir, `--user-data-dir=${user}`],
    env: { ...process.env, PORT: new URL(env.url).port, BOATHOUSE_DATA_ROOT: join(env.root, 'data'), BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1', BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_FAKE_SCRIPT: env.fakeScript, ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' },
  })
  try {
    await expect.poll(() => readFileSync(join(copied, 'control.js'), 'utf8'), { message: 'control.js restored on launch' }).not.toBe('junk')
    expect(readFileSync(join(copied, 'control.js'))).toEqual(readFileSync(repoControl))
    expect(stat()).toBe(before)
  } finally { await app2.close().catch(() => {}) }
})
