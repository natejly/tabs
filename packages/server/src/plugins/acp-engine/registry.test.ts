import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { browse, clearRegistryCache, deps, MAX_ENTRIES, NATIVE_NOTE, parseEntry, parseIndex, validArg, validCommand } from './registry.js'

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
    ['name empty', { ...good, name: '  ' }], ['name huge', { ...good, name: 'n'.repeat(161) }], ['name control char', { ...good, name: 'a\u0007b' }], ['name not a string', { ...good, name: { a: 1 } }],
    ['description huge', { ...good, description: 'd'.repeat(1025) }], ['description control', { ...good, description: 'a\nb' }],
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
