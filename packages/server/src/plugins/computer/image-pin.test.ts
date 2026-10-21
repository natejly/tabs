import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../docker/box-display')
const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8')

test('box-display image: pinned base and packages, no published ports, VNC and DevTools loopback only', () => {
  const df = read('Dockerfile')
  const lines = df.split('\n').filter((l) => !l.trim().startsWith('#'))
  const code = lines.join('\n')
  const from = lines.find((l) => /^FROM /.test(l))!
  assert.match(from, /^FROM node:20-bookworm@sha256:[0-9a-f]{64}$/)
  assert.ok(!/latest/.test(code))
  assert.ok(!/EXPOSE/.test(code))
  const pkgs = code.match(/apt-get install[^&]*/)![0].split(/\s+/).filter((w) => /^[a-z0-9][a-z0-9.+-]*(=|$)/.test(w) && w !== 'apt-get' && w !== 'install' && w !== 'y')
  assert.ok(pkgs.length >= 10)
  for (const p of pkgs) assert.match(p, /^[a-z0-9.+-]+=\S+$/, `${p} needs an exact version`)
  for (const need of ['xvfb', 'openbox', 'chromium', 'x11vnc', 'xdotool', 'scrot', 'imagemagick', 'socat']) assert.ok(pkgs.some((p) => p.startsWith(`${need}=`)), need)
  assert.ok(!/CHANGEME|TODO|<digest>|placeholder/i.test(df))
  assert.match(code, /corepack enable/)
  const display = read('box-display')
  assert.match(display, /x11vnc[^\n]*-localhost/)
  assert.match(display, /Xvfb[^\n]*-nolisten tcp/)
  assert.match(read('box-browser'), /--remote-debugging-address=127\.0\.0\.1/)
})
