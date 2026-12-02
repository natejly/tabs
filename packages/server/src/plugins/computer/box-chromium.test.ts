import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../docker/box-display/chromium-wrapper')

/** Runs the wrapper with a fake chromium (prints its args) and a fake xdotool that says whether a display answers. */
function launch(args: string[], display: boolean): { argv: string[]; err: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boxchr-'))
  try {
    fs.writeFileSync(path.join(dir, 'chromium'), '#!/bin/bash\nprintf "%s\\n" "$@"\n', { mode: 0o755 })
    fs.writeFileSync(path.join(dir, 'xdotool'), `#!/bin/bash\nexit ${display ? 0 : 1}\n`, { mode: 0o755 })
    const out = execFileSync('bash', ['-c', `"${script}" "$@" 2>"${dir}/err"`, 'x', ...args], { env: { PATH: `${dir}:/usr/bin:/bin`, DISPLAY: ':1', BOX_CHROMIUM_BIN: path.join(dir, 'chromium') }, encoding: 'utf8' })
    return { argv: out.split('\n').filter(Boolean), err: fs.readFileSync(path.join(dir, 'err'), 'utf8') }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

test('box chromium: an automation launch has no --headless when DISPLAY is set and answers', () => {
  const r = launch(['--headless=new', '--remote-debugging-port=0', '--no-sandbox', 'about:blank'], true)
  assert.ok(!r.argv.some((a) => a.startsWith('--headless')), r.argv.join(' '))
  assert.deepEqual(r.argv, ['--remote-debugging-port=0', '--no-sandbox', 'about:blank'])
})

test('box chromium: no display answering falls back to headless and logs it, never fails', () => {
  const r = launch(['--headless', '--remote-debugging-pipe'], false)
  assert.ok(r.argv.includes('--headless'))
  assert.match(r.err, /no screen on :1, running headless/)
})

test('box chromium: one-shot screenshot runs stay headless; no screen and no flag adds headless', () => {
  assert.ok(launch(['--headless', '--remote-debugging-port=0', '--screenshot', 'https://x'], true).argv.includes('--headless'))
  assert.equal(launch(['https://x'], false).argv[0], '--headless=new')
})
