import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APPARMOR_FILE, apparmorProfile, desktopEntry, launchArgs, linuxPaths, mainCheckout, sandboxFix, sandboxReady } from './install-linux.mjs'

test('everything installs under the home folder, with one backup beside the app', () => {
  const p = linuxPaths('/home/me')
  assert.equal(p.exe, '/home/me/.local/opt/Tabs/tabs')
  assert.equal(p.prev, '/home/me/.local/opt/Tabs.prev')
  assert.equal(p.desktop, '/home/me/.local/share/applications/tabs.desktop')
  assert.equal(p.icon(256), '/home/me/.local/share/icons/hicolor/256x256/apps/tabs.png')
})

test('the launcher entry quotes the path, takes links and registers both URL schemes', () => {
  const d = desktopEntry('/home/my name/.local/opt/Tabs/tabs')
  assert.match(d, /^Exec="\/home\/my name\/\.local\/opt\/Tabs\/tabs" %U$/m)
  assert.match(d, /^MimeType=x-scheme-handler\/boathouse;x-scheme-handler\/grokbot-clone;$/m)
  assert.match(d, /^StartupWMClass=boathouse-desktop$/m)
  assert.match(desktopEntry('/h/a"b$c/tabs'), /^Exec="\/h\/a\\"b\\\$c\/tabs" %U$/m)
})

test('the sandbox is ready with a setuid helper, open user namespaces, or a profile for this exact path', () => {
  const exe = '/home/me/.local/opt/Tabs/tabs'
  const locked = { helperUid: 1000, helperMode: 0o755, apparmorRestrict: '1' }
  assert.equal(sandboxReady(exe, locked), false)
  assert.equal(sandboxReady(exe, { ...locked, helperUid: 0, helperMode: 0o4755 }), true)
  assert.equal(sandboxReady(exe, { ...locked, helperUid: 0, helperMode: 0o755 }), false, 'root-owned but not setuid')
  assert.equal(sandboxReady(exe, { ...locked, apparmorRestrict: '0' }), true)
  assert.equal(sandboxReady(exe, { ...locked, apparmorRestrict: undefined }), true, 'no AppArmor restriction on this kernel')
  assert.equal(sandboxReady(exe, { ...locked, apparmorRestrict: '0', usernsClone: '0' }), false)
  assert.equal(sandboxReady(exe, { ...locked, profile: apparmorProfile(exe) }), true)
  assert.equal(sandboxReady(exe, { ...locked, profile: apparmorProfile('/opt/other/tabs') }), false, 'a profile for another path does not count')
})

test('the fix is two sudo commands that install and load the profile', () => {
  const [a, b] = sandboxFix('/x/tabs', '/x/tabs.apparmor')
  assert.equal(a, `sudo install -m 644 "/x/tabs.apparmor" ${APPARMOR_FILE}`)
  assert.equal(b, `sudo apparmor_parser -r ${APPARMOR_FILE}`)
  assert.match(apparmorProfile('/x/tabs'), /profile tabs-local "\/x\/tabs" flags=\(unconfined\) \{\n {2}userns,/)
})

test('the app starts under the user\'s systemd, on this display, with nothing else from this shell', () => {
  const a = launchArgs('/h/tabs', { DISPLAY: ':1', XAUTHORITY: '', PORT: '4999', TABS_DATA_ROOT: '/tmp/x' })
  assert.ok(!a.includes('--scope'), 'a scope would stay part of the install and take its variables')
  assert.ok(a.includes('--property=KillMode=process'))
  assert.deepEqual(a.filter((x) => x.startsWith('--setenv')), ['--setenv=DISPLAY=:1'])
  assert.deepEqual(a.slice(-2), ['--', '/h/tabs'])
})

test('the installed app asks the checkout for updates, not the worktree it was installed from', () => {
  assert.equal(mainCheckout('worktree /h/my code\nHEAD abc\nbranch refs/heads/build\n\nworktree /h/my code/.claude/worktrees/x\nHEAD def\ndetached\n'), '/h/my code')
})
