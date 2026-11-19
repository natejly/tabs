import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../docker/box-display')
const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8')

test('box-display image: pinned base and packages, no published ports, VNC loopback only, DevTools only a pipe on a private socket', () => {
  const df = read('Dockerfile')
  const lines = df.split('\n').filter((l) => !l.trim().startsWith('#'))
  const code = lines.join('\n')
  const from = lines.find((l) => /^FROM /.test(l))!
  assert.match(from, /^FROM node:20-bookworm@sha256:[0-9a-f]{64}$/)
  assert.ok(!/latest/.test(code))
  assert.ok(!/EXPOSE/.test(code))
  const pkgs = code.match(/apt-get install[^&]*/)![0].split(/\s+/).filter((w) => /^[a-z0-9][a-z0-9.+-]*(=\S*)?$/.test(w) && w !== 'apt-get' && w !== 'install' && w !== 'y')
  assert.ok(pkgs.length >= 10)
  // Policy: no apt package is version-pinned (Debian drops old versions on any update and a pin breaks the build); the base image digest is the anchor.
  for (const p of pkgs) assert.match(p, /^[a-z0-9.+-]+$/, `${p} must not be pinned`)
  for (const need of ['xvfb', 'openbox', 'chromium', 'x11vnc', 'xdotool', 'scrot', 'imagemagick', 'socat', 'tint2', 'xterm', 'lxterminal', 'pcmanfm', 'adwaita-icon-theme', 'fonts-jetbrains-mono', 'x11-xserver-utils']) assert.ok(pkgs.includes(need), need)
  assert.ok(!/chromium=/.test(code))
  // The provision step must never chown a mount point (a host folder refuses it on Apple containers: "Operation not permitted" failed the wake).
  assert.match(read('box-provision'), /-type d -exec mountpoint -q \{\} \\; -prune -o -exec chown/)
  assert.ok(!/CHANGEME|TODO|<digest>|placeholder/i.test(df))
  assert.match(code, /corepack enable/)
  const display = read('box-display')
  assert.match(display, /x11vnc[^\n]*-localhost/)
  assert.match(display, /Xvfb[^\n]*-nolisten tcp/)
  assert.match(display, /pgrep -r R,S,D/) // zombies are not running
  assert.match(display, /rm -f \/tmp\/\.X1-lock/)
  // DevTools: never a TCP port, only Chromium's pipe, shared on a unix socket inside the chrome user's 0700 home
  const broker = read('box-cdp-broker'), launcher = read('box-browser')
  assert.match(broker, /--remote-debugging-pipe/)
  assert.match(broker, /cdp\.sock/)
  for (const f of [broker, launcher]) assert.ok(!/remote-debugging-port|remote-debugging-address|9222/.test(f))
  // Liveness checks must not match their own command line, and skip zombies
  assert.match(launcher, /pgrep -r R,S,D -u chrome -f '\[b\]ox-cdp-broker'/)
  assert.match(broker, /spawn\('\/usr\/bin\/chromium'/) // bypasses the headed wrapper
  assert.match(broker, /--window-size=1280,756/) // above the 44px dock
  assert.match(display, /xsetroot -solid/)
  assert.match(display, /up tint2 \|\|/)
  assert.match(code, /ENV DISPLAY=:1/)
  for (const f of ['box-term', 'box-term-listen', 'chromium-wrapper', 'tint2rc', 'browser.desktop', 'terminal.desktop', 'files.desktop', 'lxterminal.conf']) assert.ok(fs.existsSync(path.join(dir, f)), f)
  assert.match(read('box-term'), /oflag=nofollow/)
  assert.match(read('box-term'), /conv=nocreat/)
  assert.match(read('box-term-listen'), /mkfifo -m 622/)
  assert.match(read('box-term-listen'), /lxterminal --no-remote[^\n]*-e "bash -l"/)
  assert.match(read('box-term-listen'), /xterm[^\n]*-e bash -l/) // fallback
  assert.match(read('box-term-listen'), /files\) .*pcmanfm --no-desktop \/home\/box/)
  assert.match(read('box-term'), /\[ "\$1" = files \] && W=files \|\| W=go/) // only a fixed word reaches the FIFO
  assert.match(read('files.desktop'), /Exec=box-term files/)
  assert.match(read('tint2rc'), /terminal\.desktop[\s\S]*files\.desktop/)
  assert.match(code, /COPY lxterminal\.conf \/usr\/share\/lxterminal\/lxterminal\.conf/)
  assert.match(code, /useradd[^\n]*-u 1100[^\n]*box[\s\S]*useradd[^\n]*chrome/)
  assert.ok(!/sudo|usermod|addgroup|adduser/.test(code), 'no sudo, and the two users share no group')
  assert.match(code, /chmod 700 \/home\/box \/home\/chrome/)
})

test('box-display image: Word and Excel tooling sits beside Impress, pinned, with components only', () => {
  const code = read('Dockerfile').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')
  for (const p of ['libreoffice-impress-nogui', 'libreoffice-writer-nogui', 'libreoffice-calc-nogui']) assert.match(code, new RegExp(`^\\s+${p} \\\\$`, 'm'), p)
  assert.ok(!/^\s+libreoffice(-nogui)? \\$/m.test(code), 'no libreoffice meta-package')
  assert.match(code, /pip3 install[^&]*python-pptx==1\.0\.2 python-docx==\d+\.\d+\.\d+ openpyxl==\d+\.\d+\.\d+/)
})
