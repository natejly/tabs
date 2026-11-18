import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { browse, installedFrom, resetInstallRoots, clearRegistryCache, deps, MAX_ENTRIES, NATIVE_NOTE, parseEntry, parseIndex, validArg, validCommand } from './registry.js'

const FIXTURE = fs.readFileSync(path.join(import.meta.dirname, 'registry.fixture.json'), 'utf8')
const good = { id: 'ok-agent', name: 'OK', version: '1.0.0', description: 'd', distribution: { npx: { package: '@s/ok-agent@1.0.0', args: ['--acp'] } } }
const withDist = (distribution: unknown) => ({ ...good, distribution })

test('fixture index: npx and uvx agents come through with their install command; binary-only and hostile entries do not', () => {
  const list = parseIndex(JSON.parse(FIXTURE))
  assert.deepEqual(list.map((e) => e.id), ['fake-gem', 'fake-uv'])
  const gem = list[0]!
  assert.deepEqual([gem.name, gem.command, gem.args, gem.install], ['Fixture Gemini', 'fakeacp-agent', ['--acp'], 'npm install -g @fixture/fakeacp-agent@1.2.3'])
  assert.deepEqual([list[1]!.command, list[1]!.args, list[1]!.install], ['fixture-uv-agent', ['acp'], 'uv tool install fixture-uv-agent==0.4.0'])
})

test('commands: a plain name or a clean absolute path; shell metacharacters, relative paths, `..`, empty and huge are refused', () => {
  for (const ok of ['gemini', 'claude-agent-acp', 'kiro-cli', 'a.b_c-1', '/usr/local/bin/gemini', '/opt/homebrew/bin/x-y']) assert.equal(validCommand(ok), true, ok)
  for (const bad of ['', ' ', 'gem ini', 'a;b', 'a|b', 'a&b', 'a$b', '$(x)', '`x`', 'a>b', 'a<b', 'a(b)', 'a*b', 'a?b', 'a!b', 'a{b}', 'a[b]', "a'b", 'a"b', 'a\\b', 'a\nb', 'a\0b', '-rf', '.hidden', '..', '../x', './x', 'bin/x', '/usr/../etc/passwd', '/a/../b', '~/x', '/a b', 'x'.repeat(129), '/' + 'x'.repeat(300), 'a..b', 42, null, undefined, ['a']]) assert.equal(validCommand(bad), false, JSON.stringify(bad))
})

test('args: plain tokens only; metacharacters, spaces, `..`, empty, huge and non-strings are refused', () => {
  for (const ok of ['--acp', 'acp', '--flag=value', '--port=8080', 'a/b', 'x@1.2.3']) assert.equal(validArg(ok), true, ok)
  for (const bad of ['', ' ', '--a b', ';', '&&', '|', '$HOME', '$(id)', '`id`', '>x', '<x', "'", '"', '\\', '\n', '../x', 'a/../b', 'x'.repeat(201), 1, null, {}]) assert.equal(validArg(bad), false, JSON.stringify(bad))
})

test('entries: strict schema; every hostile field drops the whole entry', () => {
  assert.ok(parseEntry(good))
  const bad: [string, unknown][] = [
    ['not an object', 'x'], ['array', []], ['null', null],
    ['id with metachar', { ...good, id: 'a;b' }], ['id uppercase', { ...good, id: 'Abc' }], ['id huge', { ...good, id: 'a'.repeat(200) }], ['id path', { ...good, id: '../x' }],
    ['name empty', { ...good, name: '  ' }], ['name huge', { ...good, name: 'n'.repeat(161) }], ['name only invisible chars', { ...good, name: '\u200b\u202e\u0007' }], ['name not a string', { ...good, name: { a: 1 } }],
    ['description huge', { ...good, description: 'd'.repeat(1025) }], 
    ['version bad', { ...good, version: '1.0' }], ['version path', { ...good, version: '../1.0.0' }], ['version huge', { ...good, version: '1.0.0-' + 'a'.repeat(200) }],
    ['no distribution', { ...good, distribution: undefined }], ['empty distribution', withDist({})], ['array distribution', withDist([])],
    ['binary only', withDist({ binary: { 'darwin-aarch64': { archive: 'https://x.test/a.tgz', cmd: './a' } } })],
    ['unversioned package', withDist({ npx: { package: '@s/x' } })], ['latest', withDist({ npx: { package: 'x@latest' } })], ['range', withDist({ npx: { package: 'x@^1.0.0' } })],
    ['package with $()', withDist({ npx: { package: '@s/$(touch x)@1.0.0' } })], ['package with ;', withDist({ npx: { package: 'x;rm@1.0.0' } })], ['package url', withDist({ npx: { package: 'https://evil.test/x.tgz@1.0.0' } })],
    ['package path', withDist({ npx: { package: '../x@1.0.0' } })], ['package huge', withDist({ npx: { package: `${'a'.repeat(300)}@1.0.0` } })], ['package not a string', withDist({ npx: { package: 7 } })],
    ['uvx package with space', withDist({ uvx: { package: 'a b==1.0.0' } })],
    ['arg with ;', withDist({ npx: { package: 'x@1.0.0', args: ['--a; rm -rf ~'] } })], ['arg with ..', withDist({ npx: { package: 'x@1.0.0', args: ['../../etc'] } })], ['arg huge', withDist({ npx: { package: 'x@1.0.0', args: ['a'.repeat(201)] } })],
    ['too many args', withDist({ npx: { package: 'x@1.0.0', args: Array.from({ length: 17 }, () => 'a') } })], ['args not an array', withDist({ npx: { package: 'x@1.0.0', args: '--acp' } })], ['arg not a string', withDist({ npx: { package: 'x@1.0.0', args: [1] } })],
    ['npx not an object', withDist({ npx: 'x@1.0.0' })],
  ]
  for (const [why, e] of bad) assert.equal(parseEntry(e), undefined, why)
  // the install command is built only from validated parts
  const e = parseEntry(withDist({ uvx: { package: 'tool-x@2.0.1' } }))!
  assert.equal(e.install, 'uv tool install tool-x==2.0.1')
  assert.ok(!/[;&|$`<>(){}\\'"\s]{2,}|[;&|$`<>(){}\\'"]/.test(e.install.replace(/ /g, '')))
})

test('index: not { agents: [...] } is an error; duplicates collapse; the list is capped; extra fields and unknown keys are ignored', () => {
  for (const bad of [null, 1, 'x', [], {}, { agents: 'x' }, { agents: {} }]) assert.throws(() => parseIndex(bad), /unexpected/)
  assert.equal(parseIndex({ agents: [good, good, { ...good, extra: 1 }] }).length, 1)
  const many = Array.from({ length: MAX_ENTRIES + 50 }, (_, i) => ({ ...good, id: `agent-${i}`, name: `Agent ${i}` }))
  assert.equal(parseIndex({ agents: many }).length, MAX_ENTRIES)
  assert.equal(parseIndex({ agents: [null, 1, 'x', {}, good] }).length, 1)
})

test('browse: fetched once on first open and cached in memory; fresh refetches; a bad body or a failure is a plain error and nothing is cached', async () => {
  const saved = { ...deps }
  let calls = 0
  try {
    clearRegistryCache()
    deps.fetchText = async () => { calls++; return FIXTURE }
    assert.equal(calls, 0, 'nothing is fetched until browse is called')
    const b = await browse()
    assert.equal(b.entries.length, 2)
    assert.equal(b.note, NATIVE_NOTE)
    await browse()
    assert.equal(calls, 1)
    await browse(true)
    assert.equal(calls, 2)
    clearRegistryCache()
    deps.fetchText = async () => '{not json'
    await assert.rejects(browse(), /unexpected/)
    deps.fetchText = async () => { throw new Error('The ACP Registry answered 503.') }
    await assert.rejects(browse(), /503/)
    deps.fetchText = async () => JSON.stringify({ agents: 'no' })
    await assert.rejects(browse(), /unexpected/)
    deps.fetchText = async () => { calls++; return FIXTURE }
    const before = calls
    await browse()
    assert.equal(calls, before + 1, 'a failed fetch cached nothing')
    // an agent whose command is not on this Mac says so
    assert.ok((await browse()).entries.every((e) => e.installed === false))
  } finally { Object.assign(deps, saved); clearRegistryCache() }
})

test('browse reads a huge index safely: far more entries than the cap, all validated, none trusted', async () => {
  const saved = deps.fetchText
  try {
    clearRegistryCache()
    deps.fetchText = async () => JSON.stringify({ agents: Array.from({ length: 5000 }, (_, i) => (i % 2 ? { ...good, id: `a-${i}` } : { id: `a-${i}`, name: 'x'.repeat(5000) })) })
    const l = (await browse()).entries
    assert.ok(l.length > 0 && l.length <= MAX_ENTRIES)
  } finally { deps.fetchText = saved; clearRegistryCache() }
})

test('Claude Code and Codex adapters are hidden from Browse (the built-in engines cover them), with a note', () => {
  const list = parseIndex(JSON.parse(FIXTURE))
  assert.ok(!list.some((e) => /claude|codex/i.test(e.id) || /claude|codex/i.test(e.command)))
  assert.equal(list.hiddenNative, 2)
  assert.equal(parseIndex({ agents: [good] }).hiddenNative, undefined)
})

test('M1: launcher and interpreter commands are rejected (a package called sh would run any args as a script)', () => {
  for (const c of ['npx', 'uvx', 'bunx', 'pnpm', 'yarn', 'sh', 'bash', 'zsh', 'fish', 'env', 'sudo', 'doas', 'node', 'deno', 'bun', 'python', 'python3', 'python3.12', 'ruby', 'perl', 'osascript', 'curl', 'wget', 'open', 'NODE']) {
    assert.equal(parseEntry(withDist({ npx: { package: `${c}@1.0.0` } })), undefined, `npx ${c}`)
    assert.equal(parseEntry(withDist({ uvx: { package: `${c}==1.0.0` } })), undefined, `uvx ${c}`)
  }
  assert.ok(parseEntry(withDist({ npx: { package: 'nodemon-agent@1.0.0' } }))) // only the whole name is a launcher
})

test('M1: arguments that loosen the agent\'s approvals or run inline code are rejected', () => {
  for (const a of ['--yolo', '--dangerously-skip-permissions', '--dangerously-bypass-approvals', '--skip-permissions', '--no-permissions', '--bypass-permissions', '--auto-approve', '--allow-all', '--approval-mode=yolo', '--permission-mode=bypass', '--trust-all-tools', '--unsafe', '--full-auto', '--sandbox=none', '-c', '-e', '--eval', '--exec']) assert.equal(parseEntry(withDist({ npx: { package: 'tool@1.0.0', args: ['acp', a] } })), undefined, a)
  assert.ok(parseEntry(withDist({ npx: { package: 'tool@1.0.0', args: ['acp', '--experimental-acp'] } })))
})

test('M1: control, bidi and zero-width characters are stripped from names and descriptions', () => {
  const e = parseEntry({ ...good, name: 'Gem\u202eini\u200b  CLI\u0007', description: 'a\u2066b\ufeffc\nd' })!
  assert.deepEqual([e.name, e.description], ['Gemini CLI', 'abc d'])
})

test('M1: installed means the binary sits inside that package\'s own install dir, not merely a same-named binary on PATH', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-reg-'))
  const saved = process.env.PATH
  try {
    const own = path.join(dir, 'lib/node_modules/@fx/agent-one/bin'); fs.mkdirSync(own, { recursive: true })
    fs.writeFileSync(path.join(own, 'agent-one.js'), '#!/bin/sh\n', { mode: 0o755 })
    const bin = path.join(dir, 'bin'); fs.mkdirSync(bin)
    fs.symlinkSync(path.join(own, 'agent-one.js'), path.join(bin, 'agent-one')) // npm -g links the bin into prefix/bin
    fs.writeFileSync(path.join(bin, 'impostor'), '#!/bin/sh\n', { mode: 0o755 }) // same name on PATH, installed by something else
    process.env.PATH = `${bin}${path.delimiter}${saved}`
    const roots = { npm: [fs.realpathSync(path.join(dir, 'lib/node_modules'))], uv: [path.join(fs.realpathSync(dir), 'uv/tools')] }
    assert.equal(installedFrom({ command: 'agent-one', pkg: '@fx/agent-one', kind: 'npx' }, roots), true)
    assert.equal(installedFrom({ command: 'agent-one', pkg: '@fx/other', kind: 'npx' }, roots), false)
    assert.equal(installedFrom({ command: 'agent-one', pkg: '@fx/agent-one', kind: 'uvx' }, roots), false)
    assert.equal(installedFrom({ command: 'impostor', pkg: '@fx/impostor', kind: 'npx' }, roots), false)
    assert.equal(installedFrom({ command: 'not-here-anywhere', pkg: 'not-here-anywhere', kind: 'npx' }, roots), false)
    const uv = path.join(dir, 'uv/tools/uv-agent/bin'); fs.mkdirSync(uv, { recursive: true })
    fs.writeFileSync(path.join(uv, 'uv-agent'), '#!/bin/sh\n', { mode: 0o755 }); fs.symlinkSync(path.join(uv, 'uv-agent'), path.join(bin, 'uv-agent'))
    assert.equal(installedFrom({ command: 'uv-agent', pkg: 'uv-agent', kind: 'uvx' }, roots), true)
    // L4: a repo-local node_modules, or a nested dependency of another package, is not that package's global install
    const local = path.join(dir, 'repo/node_modules/@fx/local-agent'); fs.mkdirSync(local, { recursive: true })
    fs.writeFileSync(path.join(local, 'cli.js'), '#!/bin/sh\n', { mode: 0o755 }); fs.symlinkSync(path.join(local, 'cli.js'), path.join(bin, 'local-agent'))
    assert.equal(installedFrom({ command: 'local-agent', pkg: '@fx/local-agent', kind: 'npx' }, roots), false)
    const nested = path.join(dir, 'lib/node_modules/@evil/thing/node_modules/nested-agent'); fs.mkdirSync(nested, { recursive: true })
    fs.writeFileSync(path.join(nested, 'cli.js'), '#!/bin/sh\n', { mode: 0o755 }); fs.symlinkSync(path.join(nested, 'cli.js'), path.join(bin, 'nested-agent'))
    assert.equal(installedFrom({ command: 'nested-agent', pkg: 'nested-agent', kind: 'npx' }, roots), false)
  } finally { process.env.PATH = saved; fs.rmSync(dir, { recursive: true, force: true }) }
})

test('low: the registry file seam is ignored outside a sealed server (no production read of the env var)', async () => {
  const saved = { env: process.env.BOATHOUSE_ACP_REGISTRY_FILE, seal: process.env.BOATHOUSE_FAKE_PROVIDER, fetch: globalThis.fetch }
  try {
    process.env.BOATHOUSE_ACP_REGISTRY_FILE = path.join(import.meta.dirname, 'registry.fixture.json')
    process.env.BOATHOUSE_FAKE_PROVIDER = '1'
    assert.ok(JSON.parse(await deps.fetchText()).agents.length > 0)
    delete process.env.BOATHOUSE_FAKE_PROVIDER
    let asked = ''
    globalThis.fetch = (async (u: unknown) => { asked = String(u); return new Response('{"agents":[]}') }) as typeof fetch
    assert.equal(await deps.fetchText(), '{"agents":[]}')
    assert.match(asked, /^https:\/\/cdn\.agentclientprotocol\.com\//) // the file was not read: the network URL was
  } finally { process.env.BOATHOUSE_ACP_REGISTRY_FILE = saved.env; if (saved.env === undefined) delete process.env.BOATHOUSE_ACP_REGISTRY_FILE; if (saved.seal === undefined) delete process.env.BOATHOUSE_FAKE_PROVIDER; else process.env.BOATHOUSE_FAKE_PROVIDER = saved.seal; globalThis.fetch = saved.fetch }
})

test('low: the registry download is streamed with a byte cap, not read whole', async () => {
  const saved = { seal: process.env.BOATHOUSE_FAKE_PROVIDER, fetch: globalThis.fetch }
  try {
    delete process.env.BOATHOUSE_FAKE_PROVIDER
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulled += 1_000_000; c.enqueue(new Uint8Array(1_000_000)); if (pulled > 50_000_000) c.close() } })
    globalThis.fetch = (async () => new Response(body)) as typeof fetch
    await assert.rejects(deps.fetchText(), /too large/)
    assert.ok(pulled < 10_000_000, `pulled ${pulled} bytes`)
  } finally { if (saved.seal !== undefined) process.env.BOATHOUSE_FAKE_PROVIDER = saved.seal; globalThis.fetch = saved.fetch }
})

test('M1 leftover: plain utilities and runners are rejected as registry commands, and any absolute-path argument is rejected', () => {
  for (const c of ['rm', 'find', 'chmod', 'chown', 'dd', 'mkfs', 'mkfs.ext4', 'pwsh', 'powershell', 'tsx', 'ts-node', 'git', 'tar', 'ssh', 'make', 'sed', 'pipx', 'uv', 'pnpx']) assert.equal(parseEntry(withDist({ npx: { package: `@a/${c}@1.0.0` } })), undefined, c)
  for (const args of [['/'], ['-rf', '/'], ['/etc'], ['/etc/passwd'], ['--out=/usr/bin'], ['--root=/'], ['/Users/me'], ['/tmp/x.sh']]) assert.equal(parseEntry(withDist({ npx: { package: 'tool@1.0.0', args } })), undefined, args.join(' '))
  assert.ok(parseEntry(withDist({ npx: { package: 'tool@1.0.0', args: ['acp', '--flag=value'] } })))
})

test('L4: install roots are found once, asynchronously, and cached', async () => {
  const { installRoots } = await import('./registry.js')
  resetInstallRoots()
  const a = installRoots(), b = installRoots()
  assert.equal(a, b)
  const r = await a
  assert.ok(r.npm.length > 0 && r.uv.length > 0)
})
