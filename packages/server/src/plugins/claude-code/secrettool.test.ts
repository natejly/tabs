import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { callSecret, SECRET_NAME, secretTool } from './secrettool.js'

test('request_secret takes a name, a kind and a note, never a session id; an ended session is refused', async () => {
  const t = secretTool()
  assert.deepEqual(Object.keys((t.inputSchema as { properties: object }).properties), ['name', 'kind', 'note'])
  assert.equal((t.inputSchema as { additionalProperties: boolean }).additionalProperties, false)
  assert.equal(SECRET_NAME, 'mcp__boathouse__request_secret')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const r = await callSecret(ctx, 'nope', { name: 'x', note: 'y' }, new AbortController().signal)
    assert.equal(r.isError, true)
  } finally { cleanup() }
})

test('a typed secret is never shared by send_to_owner: by path, by a link, by a hard link; the sweep removes old ones (sec-8-01, sec-8-04)', async () => {
  const fs = await import('node:fs'), path = await import('node:path'), os = await import('node:os')
  const { resolveShare, tempOf, SECRETS_DIR } = await import('./sendmedia.js')
  const { sweepSecretFiles, SECRET_KEEP_MS } = await import('./secrettool.js')
  const sid = `qfg-${process.pid}-${Date.now()}`
  const t = tempOf(sid), sd = path.join(t, SECRETS_DIR)
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'qfg-wt-'))
  fs.mkdirSync(sd, { recursive: true })
  const f = path.join(sd, 'openai_key'); fs.writeFileSync(f, 'sk-typed-by-owner', { mode: 0o600 })
  try {
    assert.throws(() => resolveShare(f, [wt, t]), /secret the owner typed/)
    assert.throws(() => resolveShare(`${t}/secrets/../secrets/openai_key`, [wt, t]), /secret the owner typed/)
    assert.throws(() => resolveShare(f.replace('/secrets/', '/SECRETS/'), [wt, t]), /secret the owner typed|No such file/)
    fs.symlinkSync(f, path.join(wt, 'link.txt'))
    assert.throws(() => resolveShare('link.txt', [wt, t]), /secret the owner typed/)
    fs.linkSync(f, path.join(wt, 'hard.txt'))
    assert.throws(() => resolveShare('hard.txt', [wt, t]), /secret the owner typed/)
    fs.writeFileSync(path.join(t, 'shot.png'), 'x'); assert.ok(resolveShare(path.join(t, 'shot.png'), [wt, t])) // the rest of the temp folder still shares
    // sweep: a fresh file stays, an old one goes, an empty folder goes
    const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'qfg-tmp-')) // the sweep reads a tmp folder of its own here, never the real one
    try {
      const d = path.join(fake, 'boathouse-share-x', SECRETS_DIR); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'k'), 'v')
      sweepSecretFiles(Date.now(), fake); assert.ok(fs.existsSync(path.join(d, 'k')))
      sweepSecretFiles(Date.now() + SECRET_KEEP_MS + 1000, fake); assert.equal(fs.existsSync(d), false)
    } finally { fs.rmSync(fake, { recursive: true, force: true }) }
    // a session ended with no host entry (after a restart) still loses its temp folder
    const { closeBrowserMcp } = await import('./browsermcp.js')
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try { closeBrowserMcp(ctx, sid); assert.equal(fs.existsSync(t), false) } finally { cleanup() }
  } finally { fs.rmSync(t, { recursive: true, force: true }); fs.rmSync(wt, { recursive: true, force: true }) }
})
