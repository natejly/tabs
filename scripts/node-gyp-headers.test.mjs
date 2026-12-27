// electron-builder's node-gyp downloads headers before it builds a native module. It was written for an older tar than the one package.json's
// override gives it, and patches/ adapts it. Offline: the installed copy against a local server, with an empty header cache.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const from = (file, ...names) => names.reduce((at, name) => createRequire(at).resolve(name), file)
const rebuild = from(resolve(import.meta.dirname, '../packages/desktop/package.json'), 'electron-builder', 'app-builder-lib', '@electron/rebuild')
const nodeGyp = join(dirname(from(rebuild, 'node-gyp/package.json')), 'bin/node-gyp.js')

test('node-gyp downloads, checks and unpacks headers with the tar it is given', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'node-gyp-headers-'))
  const V = 'v22.12.0', name = `node-${V}-headers.tar.gz`
  const include = join(dir, 'src/include/node'), big = randomBytes(400_000).toString('hex') // several chunks, so it has to stream
  mkdirSync(include, { recursive: true })
  writeFileSync(join(include, 'node.h'), big)
  writeFileSync(join(include, 'notes.txt'), 'not a header')
  const { create } = createRequire(from(rebuild, 'node-gyp/package.json'))('tar')
  await create({ file: join(dir, name), gzip: true, portable: true, cwd: join(dir, 'src'), prefix: `node-${V}` }, ['.'])
  const tgz = readFileSync(join(dir, name))
  let sum = createHash('sha256').update(tgz).digest('hex')
  const server = createServer((req, res) => {
    const body = { [`/${V}/${name}`]: tgz, [`/${V}/SHASUMS256.txt`]: `${sum}  ${name}\n` }[req.url]
    res.writeHead(body ? 200 : 404).end(body)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    // no proxy, and no npm_config_* from the pnpm that started this: node-gyp reads both
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(npm_config_|(https?|no|all)_proxy$)/i.test(k)))
    const install = (devdir) => new Promise((done, fail) => {
      const p = spawn(process.execPath, [nodeGyp, 'install', `--target=${V.slice(1)}`, `--dist-url=http://127.0.0.1:${server.address().port}`, `--devdir=${join(dir, devdir)}`], { env })
      let out = ''
      for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d })
      p.on('error', fail).on('close', (code) => done({ code, out }))
    })
    const good = await install('good')
    assert.equal(good.code, 0, good.out)
    const at = join(dir, 'good', V.slice(1))
    assert.equal(readFileSync(join(at, 'include/node/node.h'), 'utf8'), big)
    assert.ok(!existsSync(join(at, 'include/node/notes.txt')), 'only headers are unpacked')

    sum = '0'.repeat(64)
    const bad = await install('bad')
    assert.notEqual(bad.code, 0)
    assert.match(bad.out, /not match remote/)
    assert.ok(!existsSync(join(dir, 'bad', V.slice(1))), 'a download with the wrong checksum is removed')
  } finally {
    await new Promise((r) => server.close(r))
    rmSync(dir, { recursive: true, force: true })
  }
})
