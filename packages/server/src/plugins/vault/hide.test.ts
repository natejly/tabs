// What the vault may hide, and what it must leave alone. A value that is empty, or so short that it is in every text, would be replaced everywhere, and a coding session keeps the damaged text for good.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { secretRefText } from '@boathouse/protocol'
import { canHide, HIDDEN, knownSecrets, redactSecrets, rememberSecret } from '@boathouse/protocol/redact'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import type { Target, ToolDef, TurnState } from '../../tools/types.js'
import { fixture } from '../claude-code/gitfix.js'
import { launchOfAsync, writeLaunch } from '../claude-code/enginelaunch.js'
import { newRec, setup as codeSetup } from '../claude-code/fakesdk.js'
import { gitView, suggestMessage } from '../claude-code/routes.git.js'
import { save } from '../claude-code/runner.js'
import { addEvent, events } from '../claude-code/store.js'
import { boxTools } from '../computer/tools.js'
import { addProvider, derefSecret } from '../secrets/providers.js'
import vault from './index.js'
import { deps, sealV } from './secure.js'
import { byName, FIELDS, fieldsOf, secrets, upsert, type SecretInput, type SecretKind } from './store.js'

const box = boxTools.find((t) => t.name === 'box_shell')!

function setup() {
  const claude = new FakeClaude([], () => ({ subject: 'Add things', body: '' }))
  const m = makeCtx(claude, new FakeBox())
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'vault'] })
  void vault.migrate!(m.ctx)
  const agent = m.ctx.agents.get(main.id)!
  /** A record as an older version, or a restored backup, may hold it: upsert drops empty fields, and refuses a secret with nothing in it. */
  const raw = (name: string, kind: SecretKind, v: string | Record<string, string>) => {
    const s = upsert(m.ctx, { name, kind, ...(FIELDS[kind] ? { fields: { [FIELDS[kind]![0]!]: 'x-to-be-replaced' } } : { value: 'x-to-be-replaced' }) })
    return secrets(m.ctx).put({ ...s, sealed: sealV(m.ctx, typeof v === 'string' ? v : JSON.stringify(v)), fields: typeof v === 'string' ? undefined : Object.keys(v) })
  }
  const all = (t: string) => m.ctx.vault!.scrubAll!(t)
  const use = (name: string) => {
    const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const input = { command: `echo {{vault:${name}}}` }
    const e = m.ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: box.name, input, status: 'running', startedAt: 0 })
    const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
    return m.ctx.vault!.resolve({ ctx: m.ctx, t, def: box as ToolDef, turn, input, toolUseId: 'tu', toolEntryId: e.entryId, signal: new AbortController().signal, source: 'user', isChild: false } as never)
  }
  return { ...m, claude, agent, raw, all, use }
}
/** Every way a value can be written: as it is, in a URL, inside JSON, and in both kinds of base64. */
const forms = (v: string): string[] => [...new Set([v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1), Buffer.from(v).toString('base64'), Buffer.from(v).toString('base64url')])].filter(Boolean)

/** Values that are in every text. Each is stored below as a password, and none may be looked for in any form. */
const NEVER = ['', ' ', 'a', '7', 'é', 'ok', '42', '{}', '[]', '""', "''", '=>', 'null', 'NULL', ' null ', 'undefined', 'None', 'N/A', 'true', 'false', '===', '...', '({})', '!==', '=>{', '});', '...)', '<!--', '"",', '***', '!!!!!', '+/-', '********', '--------', '-=-=-=-=', '        ', '   a    ', '\n\n']
/** One text with all of them in it, in every form, and the JSON of every empty shape of a secret. */
const EMPTY_JSON = [...['login', 'card', 'contact'] as const].flatMap((k) => [{}, Object.fromEntries(FIELDS[k]!.map((f) => [f, '']))]).concat([{ password: '' }, { number: '' }]).map((f) => JSON.stringify(f))
const ORDINARY = [...NEVER, ...EMPTY_JSON].flatMap(forms).map((f) => `x ${f} y(${f});`).join('\n') + '\nconst o = {}, l = [], s = "", n = null; if (a === 7) cb({}, [], o) // ok'

test('a secret with nothing to hide leaves ordinary text alone, in every form', () => {
  const s = setup()
  try {
    const same = (what: string) => { assert.equal(s.all(ORDINARY), ORDINARY, what); for (const x of secrets(s.ctx).list()) secrets(s.ctx).del(x.id) }
    const add = (o: SecretInput) => upsert(s.ctx, { name: 'x', ...o })
    add({ kind: 'login', fields: { username: 'sam@example.com' } }); same('only a username')
    add({ kind: 'login', fields: { url: 'https://acme.example' } }); same('only a website')
    add({ kind: 'login', fields: { username: 'sam@example.com', password: '', url: 'https://acme.example' } }); same('an empty password')
    s.raw('x', 'login', { username: 'sam@example.com', password: '' }); same('an empty password, stored')
    for (const k of ['login', 'card', 'contact'] as const) {
      s.raw('x', k, {}); same(`${k}: no fields`)
      s.raw('x', k, Object.fromEntries(FIELDS[k]!.map((f) => [f, '']))); same(`${k}: every field empty`)
    }
    for (const v of NEVER) {
      s.raw('x', 'login', { username: 'sam@example.com', password: v }); same(`login ${JSON.stringify(v)}`)
      s.raw('x', 'card', { number: v, name: '', expiry: '', cvc: v }); same(`card ${JSON.stringify(v)}`)
      for (const k of ['password', 'api_key', 'other', 'card'] as const) { s.raw('x', k, v); same(`${k} ${JSON.stringify(v)}`) }
    }
    // Nor does the log redactor learn one: it hides what it knows in every chat and log.
    for (const v of knownSecrets()) assert.ok(canHide(v), `the redactor learned ${JSON.stringify(v)}`)
  } finally { s.cleanup() }
})

test('one field with nothing to hide does not stop the others from being hidden', () => {
  const s = setup()
  try {
    s.raw('visa', 'card', { number: '4111 1111 1111 1111', name: '', expiry: '', cvc: '' })
    s.raw('me', 'contact', { name: '', email: 'sam.private@example.com', phone: '', address: 'a' })
    s.raw('acme', 'login', { username: '', password: 'later-Pw-11x', url: '' })
    assert.equal(s.all(ORDINARY), ORDINARY)
    assert.equal(s.all('4111 1111 1111 1111 {} sam.private@example.com a later-Pw-11x'), '{{vault:visa.number}} {} {{vault:me.email}} a {{vault:acme.password}}')
  } finally { s.cleanup() }
})

// Before the next test: the log redactor keeps every value it learns until the process ends, and one there is a longer row of the same signs.
test('a short secret is hidden only where it stands alone, and one of signs alone everywhere', () => {
  const s = setup()
  try {
    s.raw('x', 'login', { password: '482' })
    assert.equal(s.all('482 (482) "482" 4820 a482 482_'), '{{vault:x.password}} ({{vault:x.password}}) "{{vault:x.password}}" 4820 a482 482_')
    // A short password of signs alone is no part of a word, so a letter next to it does not save it. Nor does another sign: the guide says so.
    s.raw('y', 'login', { password: '!@#$%' })
    assert.equal(s.all('mysql -p!@#$% db; https://u:!@#$%@h "!@#$%^&*()" 5!@#$%5 !@#$'), 'mysql -p{{vault:y.password}} db; https://u:{{vault:y.password}}@h "{{vault:y.password}}^&*()" 5{{vault:y.password}}5 !@#$')
  } finally { s.cleanup() }
})

test('a real secret is hidden in every form, down to 3 characters', () => {
  const s = setup()
  try {
    // 3 to 5 characters: as a whole token. The shortest real one is a card's security code.
    const REAL = ['123', 'abc', 'x9!', '4821', 'p@5s', '12/27', 'hunter', 'sunshine', 'null-Pw-1', 'nullable', 'trueblue', '!@#$%', '!@#!@', '#?!*', '!@#$%^&*', '!@#$%()', '€uro-pässword', 'pa"ss\\word$&(1)', 'ghp_SuperSecretValue1234567890', ' padded pass ']
    for (const v of REAL) {
      for (const [kind, f] of [['login', 'password'], ['card', 'cvc'], ['contact', 'phone'], ['api_key', '']] as const) {
        const x = s.raw('x', kind, f ? { [f]: v } : v)
        for (const form of forms(v)) assert.equal(s.all(`k (${form}) {}`), `k ({{vault:x${f && `.${f}`}}}) {}`, `${kind} ${form}`)
        secrets(s.ctx).del(x.id)
      }
    }
    // The whole secret as its JSON, with the username and website in it, plain and encoded.
    for (const [kind, f] of [['login', { username: 'sam@example.com', password: 'hunter2-Correct-Horse', url: 'https://acme.example' }], ['login', { username: 'sam', password: 'abc' }], ['card', { number: '4111111111111111', cvc: '123' }]] as const) {
      const x = s.raw('x', kind, f as Record<string, string>)
      for (const form of forms(JSON.stringify(f))) assert.equal(s.all(`k ${form} {}`), 'k {{vault:x}} {}', form)
      secrets(s.ctx).del(x.id)
    }
  } finally { s.cleanup() }
})

test('the call that uses a secret follows the same rule, for a login\'s username too', async () => {
  const s = setup()
  const op = deps.op
  try {
    upsert(s.ctx, { name: 'acme', kind: 'login', fields: { username: 'sam', password: 'a' }, tools: ['box_shell'], useWithoutAsking: true })
    const r = await s.use('acme')
    assert.equal(r.input.command, 'echo a', 'it is still filled in')
    assert.equal(s.ctx.vault!.scrub(`${ORDINARY} sam`, r.used), `${ORDINARY} {{vault:acme.username}}`)
    // A 1Password entry is read at use time, so it can come back empty.
    upsert(s.ctx, { name: 'op1', kind: 'password', ref: 'op://Private/Acme/password', tools: ['box_shell'], useWithoutAsking: true })
    for (const v of ['', '{}', 'undefined', '        ']) {
      deps.op = async () => v
      const o = await s.use('op1')
      assert.equal(s.ctx.vault!.scrub(ORDINARY, o.used), ORDINARY, JSON.stringify(v))
      assert.equal(s.all(ORDINARY), ORDINARY, JSON.stringify(v))
      assert.ok(!knownSecrets().has(v))
    }
    // A real one is not stored either, so once the call is long over only the log redactor can hide it.
    deps.op = async () => 'later-Op-11x'
    assert.equal(s.ctx.vault!.scrub('got later-Op-11x', (await s.use('op1')).used), 'got {{vault:op1}}')
    assert.equal(redactSecrets('got later-Op-11x'), `got ${HIDDEN}`)
    // The same entry read through a named provider, which has its own path to the log redactor.
    addProvider(s.ctx, { name: 'me', mode: 'desktop' })
    upsert(s.ctx, { name: 'op2', kind: 'password', ref: 'op://Private/Acme/password', provider: 'me', tools: ['box_shell'], useWithoutAsking: true })
    for (const v of ['', 'undefined', '--------', '********', '        ', 'later-Op-22x']) {
      deps.op = async () => v
      const o = await s.use('op2')
      assert.equal(o.input.command, `echo ${v}`)
      const real = v === 'later-Op-22x'
      assert.equal(knownSecrets().has(v), real, JSON.stringify(v))
      assert.equal(redactSecrets(`${ORDINARY} ${v}`), `${ORDINARY} ${real ? HIDDEN : v}`, JSON.stringify(v))
    }
  } finally { deps.op = op; s.cleanup() }
})

test('a saved value inside a longer one does not cut it in two, whichever was saved first', () => {
  for (const [short, long] of [['!@#$%', 'Tr0ub4dor!@#$%'], ['!@#$', 'Summer!@#$2026x'], ['#?!*', '#?!*Winter-2026'], ['hunter', 'hunter2-Correct'], ['abc', 'xyz-abc-Correct'], ['Autumn-2026', 'Autumn-2026-longer']] as const) {
    for (const first of [short, long]) {
      const s = setup()
      try {
        for (const v of [first, first === short ? long : short]) upsert(s.ctx, { name: v === short ? 'router' : 'bank', kind: 'login', fields: { username: 'sam@example.com', password: v } })
        for (const form of forms(long)) assert.equal(s.all(`DB_PASS=${form} (${short})`), 'DB_PASS={{vault:bank.password}} ({{vault:router.password}})', `${form}, ${first} first`)
      } finally { s.cleanup() }
    }
  }
})

test('a saved value that is a word of a placeholder leaves the placeholder whole', () => {
  const s = setup()
  try {
    upsert(s.ctx, { name: 'visa', kind: 'card', fields: { number: '4111 1111 1111 1111' } })
    for (const [i, v] of ['visa', 'vault', 'number'].entries()) s.raw(`w${i}`, 'login', { password: v })
    assert.equal(s.all('4111 1111 1111 1111 visa number'), '{{vault:visa.number}} {{vault:w0.password}} {{vault:w2.password}}')
  } finally { s.cleanup() }
})

test('the values of the secret a call uses do not cut another secret in two', async () => {
  const s = setup()
  const op = deps.op
  try {
    upsert(s.ctx, { name: 'router', kind: 'login', fields: { username: 'sam', password: '!@#$%' }, tools: ['box_shell'], useWithoutAsking: true })
    upsert(s.ctx, { name: 'bank', kind: 'login', fields: { password: 'Cut-0ub4dor!@#$%' } })
    upsert(s.ctx, { name: 'mail', kind: 'login', fields: { password: 'sam-Cut-99x' } })
    upsert(s.ctx, { name: 'far', kind: 'login', fields: { password: 'far-Cut-88x' } })
    const { used } = await s.use('router')
    const scrub = (t: string) => s.ctx.vault!.scrub(t, used)
    // Hidden without its name: this Bot may not be allowed to know it.
    for (const v of ['Cut-0ub4dor!@#$%', 'sam-Cut-99x']) for (const form of forms(v).slice(0, 2)) assert.equal(scrub(`bank is ${form}`), `bank is ${HIDDEN}`, form)
    assert.equal(scrub('sam -p!@#$% far-Cut-88x'), '{{vault:router.username}} -p{{vault:router.password}} far-Cut-88x', 'one that is not in the way is left to the log redactor')
    // The log redactor also knows values the vault does not hold: a key from the environment, or a 1Password value read a while ago.
    rememberSecret('Env-Cut-77x!@#$%')
    assert.equal(scrub('key Env-Cut-77x!@#$%'), `key ${HIDDEN}`)
    assert.equal(s.all('key Env-Cut-77x!@#$%'), `key ${HIDDEN}`)
    // The other way round, a 1Password value just read is looked for along with the saved ones.
    upsert(s.ctx, { name: 'op1', kind: 'password', ref: 'op://Private/Acme/password', tools: ['box_shell'], useWithoutAsking: true })
    deps.op = async () => 'Op-Cut-66x!@#$%'
    await s.use('op1')
    assert.equal(s.all('Op-Cut-66x!@#$% !@#$%'), '{{vault:op1}} {{vault:router.password}}')
  } finally { deps.op = op; s.cleanup() }
})

test('a value read through a provider: a real one is known from the read alone, and no later use brings back one that is not', async () => {
  const s = setup()
  const op = deps.op
  try {
    addProvider(s.ctx, { name: 'me', mode: 'desktop' })
    const ref = secretRefText('me', 'op://v/i/f')
    // Webhook secrets, MCP tokens and search keys rely on this read alone.
    deps.op = async () => 'only-Read-33x'
    assert.equal(await derefSecret(s.ctx, ref), 'only-Read-33x')
    assert.equal(redactSecrets('k only-Read-33x'), `k ${HIDDEN}`)
    // Others hand the value on once more, as a coding engine's variables do: from a provider, from the vault, and typed in.
    const launch = async (value: string, sensitive = false) => {
      writeLaunch(s.ctx, 'claude-code', 'default', { env: [{ key: 'X', value, sensitive }] })
      return (await launchOfAsync(s.ctx, { engine: 'claude-code' })).env.X
    }
    for (const [i, v] of ['undefined', '--------', '        '].entries()) {
      deps.op = async () => v
      s.raw(`v${i}`, 'other', v)
      assert.equal(await launch(ref), v)
      assert.equal(await launch(`{{vault:v${i}}}`), v)
      if (v.trim()) assert.equal(await launch(v, true), v)
      assert.equal(redactSecrets(ORDINARY), ORDINARY, JSON.stringify(v))
    }
    assert.equal(await launch('typed-Key-44x', true), 'typed-Key-44x')
    upsert(s.ctx, { name: 'acme', kind: 'login', fields: { username: 'sam@example.com', password: 'launch-Pw-55x' } })
    assert.equal(await launch('{{vault:acme.username}}'), 'sam@example.com')
    assert.equal(await launch('{{vault:acme.password}}'), 'launch-Pw-55x')
    assert.equal(redactSecrets('typed-Key-44x sam@example.com launch-Pw-55x'), `${HIDDEN} sam@example.com ${HIDDEN}`, 'a username is ordinary text')
  } finally { deps.op = op; s.cleanup() }
})

test('{}, [], "" and null come through a coding session\'s event, a memory and a commit message unchanged', async () => {
  const s = setup()
  const fix = fixture()
  try {
    // Every secret that has nothing to hide, at once, and one real one.
    upsert(s.ctx, { name: 'user-only', kind: 'login', fields: { username: 'sam@example.com' } })
    upsert(s.ctx, { name: 'site-only', kind: 'login', fields: { url: 'https://acme.example' } })
    upsert(s.ctx, { name: 'one-letter', kind: 'login', fields: { username: 'sam@example.com', password: 'a' } })
    s.raw('empty-login', 'login', { username: 'sam@example.com', password: '' })
    s.raw('empty-card', 'card', { number: '', name: '', expiry: '', cvc: '' })
    s.raw('empty-key', 'api_key', '')
    NEVER.forEach((v, i) => s.raw(`n${i}`, 'login', { password: v }))
    upsert(s.ctx, { name: 'real', kind: 'login', fields: { username: 'sam@example.com', password: 'hunter2-Correct-Horse' } })
    for (const x of secrets(s.ctx).list()) fieldsOf(s.ctx, x)
    const code = 'const o = {}, l = [], s = "", n = null // a default is {}, [], "" or null'

    codeSetup(s.ctx, fix.repo)
    const rec = newRec(s.agent.id, fix.repo, { id: 's1', state: 'idle', branch: 'main' })
    save(s.ctx, rec, true)
    const input = { file_path: 'a.ts', old_string: '{}', new_string: code, edits: [{ a: '[]', b: '""', c: 'null' }] }
    addEvent(s.ctx, 's1', { kind: 'tool_use', id: 'c1', name: 'Edit', input })
    addEvent(s.ctx, 's1', { kind: 'note', text: `${code} hunter2-Correct-Horse` })
    const [edit, note] = events(s.ctx, 's1') as unknown as [{ input: unknown }, { text: string }]
    assert.deepEqual(edit.input, input)
    assert.equal(note.text, `${code} {{vault:real.password}}`)

    const app = createApp(s.ctx, 'tok')
    const headers = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const send = (text: string) => app.request('/api/memories', { method: 'POST', headers, body: JSON.stringify({ agentId: s.agent.id, text }) })
    const line = 'In this repo a default is {}, [], "" or null'
    assert.equal((await send(line)).status, 201)
    assert.deepEqual((await s.ctx.slots.get('memory', { agent: s.agent }).list()).map((l) => l.text), [line])
    assert.equal((await send('The site opens with hunter2-Correct-Horse')).status, 400)

    fs.writeFileSync(path.join(fix.repo, 'README.md'), `${code}\nhunter2-Correct-Horse\n`)
    assert.equal((await suggestMessage(s.ctx, rec, (await gitView(s.ctx, rec)).view)).message, 'Add things')
    const asked = s.claude.reviews.map((r) => r.user).find((u) => u.includes('README.md'))!
    assert.ok(asked.includes(`+${code}\n+{{vault:real.password}}\n`), asked)
  } finally { s.cleanup(); fix.cleanup() }
})
