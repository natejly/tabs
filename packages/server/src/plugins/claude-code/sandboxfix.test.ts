import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apparmorRestricted, codexSandboxNote, cursorBlocked, cursorPreflight } from './sandboxfix.js'

test('only Linux with the AppArmor restriction is told apart', () => {
  assert.equal(apparmorRestricted('linux', () => '1\n'), true)
  assert.equal(apparmorRestricted('linux', () => '0\n'), false)
  assert.equal(apparmorRestricted('darwin', () => '1'), false)
})

test('Cursor: a failed preflight gives the exact profile and command; anything unclear stays quiet', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbx-'))
  const helper = join(dir, 'cursorsandbox')
  // a stand-in that behaves like the real one: reads the policy, deletes it, exits 2
  writeFileSync(helper, '#!/bin/sh\ntest -s "$2" || exit 1\nrm "$2"\necho "Failed to unshare namespaces: EPERM" >&2\nexit 2\n'); chmodSync(helper, 0o700)
  try {
    assert.equal((await cursorPreflight(helper)).code, 2)
    const fix = await cursorBlocked(helper, { restricted: true })
    assert.match(fix!, new RegExp(`profile tabs-cursor-sandbox "${helper}" flags=\\(unconfined\\) \\{\n  userns,`))
    assert.match(fix!, /sudo apparmor_parser -r \/etc\/apparmor\.d\/tabs-cursor-sandbox[\s\S]*Skip permissions/)
    assert.match(fix!, /```sh\nsudo tee [\s\S]*sudo apparmor_parser[^\n]*\n```\n/) // one copyable block, also where the message is drawn as markdown
    assert.equal(await cursorBlocked(helper, { restricted: false }), undefined)
    assert.equal(await cursorBlocked(undefined, { restricted: true }), undefined)
    assert.equal(await cursorBlocked(helper, { restricted: true, preflight: async () => ({ code: 0, err: '' }) }), undefined)
    assert.equal(await cursorBlocked(helper, { restricted: true, preflight: async () => ({ code: 2, err: 'kernel too old' }) }), undefined)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('Codex: bubblewrap\'s refusal in a command\'s output gets the fix; ordinary output does not', () => {
  const note = codexSandboxNote('bwrap: setting up uid map: Permission denied\n', { restricted: true, bwrap: '/usr/bin/bwrap' })
  assert.match(note!, /profile tabs-codex-sandbox "\/usr\/bin\/bwrap"/)
  assert.equal(codexSandboxNote('ls: cannot open: Permission denied', { restricted: true }), undefined)
  assert.equal(codexSandboxNote('bwrap: setting up uid map: Permission denied', { restricted: false }), undefined)
})

// The real helper from @cursor/sdk, where it is installed: run as this machine is, and under Ubuntu's restricted profile when aa-exec can switch to it.
const real = join(import.meta.dirname, '../../../../../node_modules/.pnpm/node_modules/@cursor/sdk-linux-x64/bin/cursorsandbox')
test('Cursor: the real helper reports a blocked namespace as exit 2', { skip: !(process.platform === 'linux' && existsSync(real) && existsSync('/usr/bin/aa-exec') && existsSync('/etc/apparmor.d/unprivileged_userns')) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbx-'))
  const wrap = join(dir, 'restricted')
  writeFileSync(wrap, `#!/bin/sh\nexec /usr/bin/aa-exec -p unprivileged_userns -- "${real}" "$@"\n`); chmodSync(wrap, 0o700)
  try {
    const r = await cursorPreflight(wrap)
    assert.equal(r.code, 2, r.err)
    assert.match(r.err, /user namespace/i)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
