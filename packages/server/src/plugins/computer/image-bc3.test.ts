import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { DISPLAY_BOX_IMAGE } from './docker.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '../../../../..')
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8')
const dockerfile = read('packages/server/docker/box-display/Dockerfile')
const code = dockerfile.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')

test('image :3 adds the common tools as packages only: no sudo, no setuid, no EXPOSE, nothing pinned, no GUI LibreOffice', () => {
  const installs = [...code.matchAll(/apt-get install[^&]*/g)].map((m) => m[0])
  const pkgs = installs.flatMap((s) => s.split(/\s+/).filter((w) => /^[a-z0-9][a-z0-9.+-]*(=\S*)?$/.test(w) && w !== 'apt-get' && w !== 'install' && w !== 'y'))
  for (const need of ['xclip', 'wmctrl', 'x11-utils', 'libgtk-3-bin', 'mousepad', 'jq', 'ripgrep', 'less', 'unzip', 'zip', 'zathura', 'feh']) assert.ok(pkgs.includes(need), need)
  for (const p of pkgs) assert.match(p, /^[a-z0-9.+-]+$/, `${p} must not be pinned`)
  assert.ok(!/sudo|doas|setuid|chmod [ugo]*[+]s|chmod [0-7]*[4-7][0-7]{3} |EXPOSE|usermod|addgroup|adduser/.test(code))
  assert.deepEqual(pkgs.filter((p) => p.startsWith('libreoffice')).sort(), ['libreoffice-calc-nogui', 'libreoffice-impress-nogui', 'libreoffice-writer-nogui'])
  assert.ok(!pkgs.some((p) => /^(libreoffice(-gtk3|-gnome|-qt5|-common)?|openssh-server|cron|dbus|policykit-1)$/.test(p)))
  assert.ok(!/^USER /m.test(code), 'no user directive (the image runs as it did)')
})

test('image :3: the base image digest is unchanged and still pinned', () => {
  assert.match(code, /^FROM node:20-bookworm@sha256:8f693eaa7e0a8e71560c9a82b55fd54c2ae920a2ba5d2cde28bac7d1c01c9ba5$/m)
})

test('image tag :3 everywhere the image is named; the legacy name is a different image and stays', () => {
  assert.equal(DISPLAY_BOX_IMAGE, 'boathouse-box-display:3')
  assert.match(read('packages/server/src/plugins/computer/docker.ts'), /LEGACY_DISPLAY_BOX_IMAGE = 'grokbot-box-display:2'/)
  assert.match(read('packages/server/package.json'), /"box:build": "docker build -t boathouse-box-display:3 docker\/box-display"/)
  assert.match(dockerfile.split('\n')[0], /tag boathouse-box-display:3\)/)
  for (const f of [
    'packages/server/src/plugins/computer/isolation.docker.test.ts', 'packages/server/src/plugins/computer/apple-container.test.ts', 'packages/server/src/plugins/chromeimport/chromeimport.docker.test.ts',
    'packages/desktop/e2e/chromeimport.spec.ts', 'docs/apple-container-eval.md', 'docs/superpowers/specs/2026-10-21-agent-desktops-design.md', 'packages/server/docker/box-display/Dockerfile', 'packages/server/package.json', 'packages/server/src/plugins/computer/docker.ts',
  ]) assert.ok(!/boathouse-box-display:2\b/.test(read(f)), `${f} still names :2`)
})
