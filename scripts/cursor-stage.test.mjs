import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { CURSOR_HOOK, CURSOR_NATIVE, CURSOR_PACKAGES, CURSOR_WORKER } from './cursor-stage.mjs'

const root = path.resolve(import.meta.dirname, '..')
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8')

test('the staging list names the worker and both SDK package dirs, and stage-server.mjs and the signing list use it', () => {
  assert.ok(fs.existsSync(path.join(root, CURSOR_WORKER.from)), 'the worker source exists')
  assert.equal(CURSOR_WORKER.to, 'server/cursor-worker.mjs')
  assert.ok(fs.existsSync(path.join(root, CURSOR_HOOK.from)) && CURSOR_HOOK.to === 'server/cursor-hook.mjs', 'the approval hook is staged beside the worker')
  assert.deepEqual(CURSOR_PACKAGES, ['@cursor/sdk', '@cursor/sdk-darwin-arm64'])
  const pkg = read('scripts/stage-server.mjs')
  assert.match(pkg, /CURSOR_PACKAGES\.map\(\(p\) => `\$\{p\}@\$\{cursorVersion\}`\)/) // installed into .stage/server/node_modules
  assert.match(pkg, /cpSync\(resolve\(root, CURSOR_WORKER\.from\), `\$\{stage\}\/\$\{CURSOR_WORKER\.to\}`\)/)
  assert.match(pkg, /cpSync\(resolve\(root, CURSOR_HOOK\.from\), `\$\{stage\}\/\$\{CURSOR_HOOK\.to\}`\)/)
  assert.match(read('packages/desktop/electron-builder.config.mjs'), /CURSOR_NATIVE\.map\(\(f\) => `Contents\/Resources\/server\/node_modules\/@cursor\/sdk-darwin-arm64\/\$\{f\}`\)/)
  assert.ok(CURSOR_NATIVE.includes('bin/cursorsandbox') && CURSOR_NATIVE.every((f) => /^(bin|vendor)\//.test(f)))
  const v = JSON.parse(read('packages/server/package.json')).dependencies['@cursor/sdk']
  assert.match(v, /^\d+\.\d+\.\d+$/, 'pinned exactly, so the staged platform package matches')
})

test('the server finds the worker at Resources/server/cursor-worker.mjs when packaged (and beside cli.ts in source)', () => {
  const cli = read('packages/server/src/plugins/cursor-engine/cli.ts')
  assert.match(cli, /resourcePath\('server', 'cursor-worker\.mjs'\)/)
  assert.match(cli, /resourcePath\('server', 'cursor-hook\.mjs'\)/)
  assert.match(cli, /resourcePath\('server', 'cursor-hook\.mjs'\)/)
  assert.match(cli, /CURSOR_WORKER|cursor-worker\.mjs/)
  assert.ok(!/ELECTRON_RUN_AS_NODE/.test(cli), 'the RunAsNode fuse is off in the packaged app')
})

test('the worker resolves @cursor/sdk from its own folder, not the repo root or the cwd', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-stage-'))
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-cwd-'))
  try {
    const sdk = path.join(d, 'server', 'node_modules', '@cursor', 'sdk')
    fs.mkdirSync(sdk, { recursive: true })
    fs.writeFileSync(path.join(sdk, 'package.json'), JSON.stringify({ name: '@cursor/sdk', version: '9.9.9', type: 'module', exports: { '.': { default: './index.js' } } }))
    fs.writeFileSync(path.join(sdk, 'index.js'), "export const Agent = {}; export const Cursor = { auth: { status: async () => ({ status: 'logged-out' }) }, models: { list: async () => [] } }\n")
    fs.copyFileSync(path.join(root, CURSOR_WORKER.from), path.join(d, 'server', 'cursor-worker.mjs'))
    const out = execFileSync(process.execPath, [path.join(d, 'server', 'cursor-worker.mjs'), 'status'], { cwd: elsewhere, encoding: 'utf8', timeout: 20_000 })
    assert.deepEqual(JSON.parse(out.trim().split('\n')[0]), { ev: 'status', installed: true, version: '9.9.9', signedIn: false, models: [] })
    // with no staged SDK beside it, the same worker says "not installed" even though the repo has one
    fs.rmSync(path.join(d, 'server', 'node_modules'), { recursive: true })
    const none = execFileSync(process.execPath, [path.join(d, 'server', 'cursor-worker.mjs'), 'status'], { cwd: root, encoding: 'utf8', timeout: 20_000 })
    assert.deepEqual(JSON.parse(none.trim().split('\n')[0]), { ev: 'status', installed: false })
  } finally { fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(elsewhere, { recursive: true, force: true }) }
})
