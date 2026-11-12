import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { scrubEnv } from '../main/env'
import { badgeLabel, bestEffort, clickTarget, daemonBackoffMs, dropKeys, groupNotes, handledKeys, notificationFor, parseApprovals, parseSeen, parseSse, redactToken, remember, SEEN_MAX, shouldNotify, statusLabel } from '../main/logic'

test('scrubEnv drops secrets, keeps the rest', () => {
  const out = scrubEnv({ PATH: '/bin', HOME: '/h', XAI_API_KEY: 'k', GITHUB_TOKEN: 't', db_password: 'p', BOATHOUSE_UC_CREDENTIAL: 'c', SSH_AUTH_SOCK: 's', X: undefined })
  assert.deepEqual(out, { PATH: '/bin', HOME: '/h' })
})

test('statusLabel', () => {
  assert.equal(statusLabel({ halted: false, pending: 0 }), 'Running')
  assert.equal(statusLabel({ halted: false, pending: 2 }), '2 waiting for approval')
  assert.equal(statusLabel({ halted: true, pending: 2 }), 'Stopped')
})

test('parseSse handles partial frames, comments, CRLF', () => {
  const a = parseSse(': hi\n\nevent: entry\ndata: {"a":1}\n\nevent: agent\ndata: {"b"')
  assert.deepEqual(a.frames, [{ event: 'entry', data: '{"a":1}' }])
  assert.equal(a.rest, 'event: agent\ndata: {"b"')
  const b = parseSse(a.rest + ':2}\r\n\r\n')
  assert.deepEqual(b.frames, [{ event: 'agent', data: '{"b":2}' }])
  assert.equal(b.rest, '')
})

const entry = (body: Entry['body']): Entry => ({ seq: 1, updatedSeq: 1, entryId: 'e1', agentId: 'a', sessionId: 's', createdAt: 1, body })

test('notificationFor', () => {
  const ap = { kind: 'approval', approvalId: 'x', toolUseId: 't', surface: 'host_shell', title: 'Run', summary: 'ls', detail: '', status: 'pending' } as const
  assert.equal(notificationFor(entry(ap), 'Bob')?.title, 'Bob needs approval')
  assert.equal(notificationFor(entry(ap), 'Bob')?.body, 'Run: ls')
  assert.equal(notificationFor(entry({ ...ap, status: 'approved' }), 'Bob'), null)
  const job = { kind: 'assistant_text', text: 'x'.repeat(300), streaming: false, proactive: { source: 'task', why: 'w' } } as const
  assert.equal(notificationFor(entry(job), 'Bob')?.body.length, 140)
  assert.equal(notificationFor(entry({ ...job, proactive: { source: 'routine', why: 'w' } }), 'Bob'), null)
  assert.equal(notificationFor(entry({ ...job, held: true }), 'Bob'), null)
  assert.equal(notificationFor(entry({ ...job, streaming: true }), 'Bob'), null)
  assert.equal(notificationFor(entry({ kind: 'assistant_text', text: 'hi', streaming: false }), 'Bob'), null)
  assert.ok(notificationFor(entry({ kind: 'error', message: 'Daily spend limit reached' }), 'Bob'))
  assert.ok(notificationFor(entry({ kind: 'error', message: 'The job failed' }), 'Bob'))
  assert.equal(notificationFor(entry({ kind: 'error', message: 'boom' }), 'Bob'), null)
  assert.equal(notificationFor(entry({ kind: 'task_event', taskId: 't', taskKind: 'subagent', title: 'Fix', event: 'finished', result: 'done' }), 'Bob')?.title, 'Bob: Fix finished')
  assert.equal(notificationFor(entry({ kind: 'task_event', taskId: 't', taskKind: 'shell', title: 'ls', event: 'finished' }), 'Bob'), null)
  assert.ok(notificationFor(entry({ kind: 'task_event', taskId: 't', taskKind: 'shell', title: 'ls', event: 'failed' }), 'Bob'))
  const failed = entry({ kind: 'task_event', taskId: 't', taskKind: 'shell', title: 'ls', event: 'failed', result: 'ENOENT /Users/me/x' })
  assert.ok(!/ENOENT/.test(notificationFor(failed, 'Bob')!.body))
  assert.ok(/ENOENT/.test(notificationFor(failed, 'Bob', true)!.body))
  const g = notificationFor(entry({ kind: 'notice', text: 'Google needs you to sign in again for a@x.co ([Reconnect](boathouse://connect/google), or Apps → Google Workspace).' }), 'Bob')!
  assert.deepEqual([g.title, g.key, /\]|boathouse:/.test(g.body)], ['Google needs you to sign in again', 'e1:google', false])
  assert.equal(notificationFor(entry({ kind: 'notice', text: 'Something else' }), 'Bob'), null)
  const raw = 'Model error (500): fail {"type":"error"}'
  assert.ok(!/\{/.test(notificationFor(entry({ kind: 'error', message: raw }), 'Bob')!.body))
  assert.ok(/\{/.test(notificationFor(entry({ kind: 'error', message: raw }), 'Bob', true)!.body))
})

test('groupNotes batches one chat and leaves two chats separate', () => {
  const one = groupNotes([{ agentId: 'a', agentName: 'Ada', title: 'Ada needs approval', body: 'Run' }])
  assert.equal(one[0]!.title, 'Ada needs approval')
  const many = groupNotes([
    { agentId: 'a', agentName: 'Ada', title: 't1', body: 'Run' },
    { agentId: 'a', agentName: 'Ada', title: 't2', body: 'Failed' },
    { agentId: 'b', agentName: 'Bea', title: 'Bea: Job finished', body: 'ok' },
  ])
  assert.equal(many.length, 2)
  assert.equal(many[0]!.title, 'Ada: 2 updates')
  assert.match(many[0]!.body, /Run/)
  assert.equal(many[1]!.agentId, 'b')
})

test('daemonBackoffMs 2s -> 60s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 10].map(daemonBackoffMs), [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000])
})

import { normalizeServerUrl, pageCsp, resolveServer } from '../main/remote'

test('normalizeServerUrl', () => {
  assert.deepEqual(normalizeServerUrl(' https://h.t.ts.net/ '), { url: 'https://h.t.ts.net' })
  assert.deepEqual(normalizeServerUrl('http://localhost:4000//?x=1#y'), { url: 'http://localhost:4000' })
  assert.deepEqual(normalizeServerUrl('https://h/base/'), { url: 'https://h/base' })
  assert.ok('warning' in normalizeServerUrl('http://100.64.0.1:4000'))
  assert.ok(!('warning' in normalizeServerUrl('http://127.0.0.1:4000')))
  for (const bad of ['', 'nope', 'ftp://h', 'file:///x']) assert.ok('error' in normalizeServerUrl(bad), bad)
})

test('resolveServer: local vs remote', () => {
  assert.deepEqual(resolveServer(null, () => 'tok'), { url: 'http://localhost:4000', token: 'tok' })
  const r = { url: 'https://h.ts.net', token: 'rt' }
  assert.deepEqual(resolveServer(r, () => { throw new Error('must not read server.json') }), r)
})

test('pageCsp adds only the remote origin', () => {
  assert.match(pageCsp(), /connect-src 'self' http:\/\/127\.0\.0\.1:4000 http:\/\/localhost:4000 ws:\/\/127\.0\.0\.1:4000 ws:\/\/localhost:4000;/)
  assert.match(pageCsp('https://h.ts.net/base'), /localhost:4000 https:\/\/h\.ts\.net ws:\/\/127\.0\.0\.1:4000 ws:\/\/localhost:4000 wss:\/\/h\.ts\.net;/)
})

test('pageCsp ws origins are exactly the server origins: no wildcard, no scheme-only source', () => {
  const csp = pageCsp('https://h.ts.net')
  const conn = /connect-src ([^;]*);/.exec(csp)![1].split(' ')
  for (const o of conn.filter((x) => /^wss?:/.test(x))) assert.match(o, /^wss?:\/\/[a-z0-9.-]+(:\d+)?$/)
  assert.ok(!conn.some((x) => x === 'ws:' || x === 'wss:' || x.includes('*')))
})

test('pageCsp dev variant allows inline scripts and the HMR websocket', () => {
  const dev = pageCsp(undefined, 'http://localhost:5173')
  assert.match(dev, /default-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline';/)
  assert.match(dev, /localhost:4000 ws:\/\/localhost:5173;/)
  assert.doesNotMatch(pageCsp(), /(default|script)-src[^;]*unsafe-inline/)
})

test('pageCsp allows only blob: media (spoken replies)', () => {
  assert.match(pageCsp(), /img-src 'self' data: blob:; media-src blob:; style-src/)
  assert.doesNotMatch(pageCsp(), /media-src[^;]*(\*|https?:|data:)/)
})

test('pageCsp allows only canvas: frames', () => {
  assert.match(pageCsp(), /frame-src canvas:$/)
  assert.match(pageCsp('https://h.ts.net', 'http://localhost:5173'), /frame-src canvas:$/)
})

test('redactToken masks every occurrence and tolerates an empty token', () => {
  assert.equal(redactToken('a ghp_x b ghp_x', 'ghp_x'), 'a *** b ***')
  assert.equal(redactToken('plain', ''), 'plain')
})

test('privacyPaneUrl maps only IMSG_PANES to fixed Settings URLs', async () => {
  const { privacyPaneUrl } = await import('../main/privacy')
  assert.equal(privacyPaneUrl('files'), 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles')
  assert.equal(privacyPaneUrl('automation'), 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation')
  assert.equal(privacyPaneUrl('contacts'), 'x-apple.systempreferences:com.apple.preference.security?Privacy_Contacts')
  for (const bad of ['', 'Files', 'camera', 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera', 'https://evil.example', '__proto__', 'constructor', null, undefined, 5, {}])
    assert.equal(privacyPaneUrl(bad), null, String(bad))
})

test('the external-open allowlist still rejects x-apple.systempreferences: and other schemes', async () => {
  const { isOpenableExternally } = await import('../main/external')
  for (const u of ['x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url'])
    assert.equal(isOpenableExternally(u), false, u)
  assert.equal(isOpenableExternally('https://example.com'), true)
})

test('handledKeys: an answered approval retires its pending notification; a pending one does not', () => {
  const ap = { kind: 'approval', approvalId: 'x', toolUseId: 't', surface: 'host_shell', title: 'Run', summary: 'ls', detail: '', status: 'pending' } as const
  assert.deepEqual(handledKeys(entry(ap)), [])
  for (const status of ['approved', 'denied', 'expired', 'skipped', 'stopped'] as const) assert.deepEqual(handledKeys(entry({ ...ap, status })), ['e1:pending'])
  assert.deepEqual(handledKeys(entry({ kind: 'error', message: 'x' })), [])
})

test('dropKeys closes only emptied groups', () => {
  const a = { keys: new Set(['k1']) }, b = { keys: new Set(['k2', 'k3']) }
  assert.deepEqual(dropKeys([a, b], ['k1', 'k2']), [a])
  assert.deepEqual([...b.keys], ['k3'])
  assert.deepEqual(dropKeys([a, b], ['nope']), [])
})

test('seen set persists as bounded JSON and survives garbage', () => {
  assert.deepEqual(parseSeen(undefined), [])
  assert.deepEqual(parseSeen('not json'), [])
  assert.deepEqual(parseSeen('{"a":1}'), [])
  assert.deepEqual(parseSeen('["a",1,"b"]'), ['a', 'b'])
  const s = new Set<string>()
  for (let i = 0; i < SEEN_MAX + 20; i++) remember(s, `k${i}`)
  assert.equal(s.size, SEEN_MAX)
  assert.ok(!s.has('k0') && s.has(`k${SEEN_MAX + 19}`))
  assert.equal(parseSeen(JSON.stringify([...s])).length, SEEN_MAX)
})

test('groupNotes reports the keys each notification covers', () => {
  const g = groupNotes([{ agentId: 'a', agentName: 'Ada', title: 't', body: 'x', key: 'k1' }, { agentId: 'a', agentName: 'Ada', title: 't', body: 'y', key: 'k2' }])
  assert.deepEqual(g[0]!.keys, ['k1', 'k2'])
})

test('approval notifications reach the owner', () => {
  const ap = { kind: 'approval', approvalId: 'x1', toolUseId: 't', surface: 'host_shell', title: 'Run', summary: 'ls', detail: '', status: 'pending' } as const
  const n = notificationFor(entry(ap), 'Bob')!
  assert.equal(n.approvalId, 'x1')
  assert.equal(clickTarget({ agentId: 'a' }), 'chat:a') // a notification opens the chat that holds the card
  assert.equal(clickTarget({ agentId: 'a' }), 'chat:a')
  const note = (approvalId?: string) => ({ agentId: 'a', agentName: 'Bob', title: 't', body: 'b', approvalId })
  const g = groupNotes([note('p1'), note('p2'), note(), note()])
  assert.deepEqual(g.map((x) => x.approvalId), ['p1', 'p2', undefined])
  assert.equal(g[2]!.title, 'Bob: 2 updates')
  const base = { enabled: true, approval: true, focused: false, visible: true, visibleChat: null, agentId: 'a' }
  assert.equal(shouldNotify(base), true) // tabbed off
  assert.equal(shouldNotify({ ...base, focused: true, visibleChat: 'b' }), true) // other chat on screen
  assert.equal(shouldNotify({ ...base, focused: true, visibleChat: null }), true) // not a chat view
  assert.equal(shouldNotify({ ...base, focused: true, visibleChat: 'a' }), false) // already looking at it
  assert.equal(shouldNotify({ ...base, focused: true, visible: false, visibleChat: 'a' }), true)
  assert.equal(shouldNotify({ ...base, approval: false, focused: true }), false)
  assert.equal(shouldNotify({ ...base, approval: false }), true)
  assert.equal(shouldNotify({ ...base, enabled: false }), false)
  assert.equal(badgeLabel(3, false), '3')
  assert.equal(badgeLabel(3, true), '')
  assert.equal(badgeLabel(0, false), '')
  assert.deepEqual(parseApprovals([{ approvalId: 'a' }, { approvalId: 'b' }, {}]), ['a', 'b'])
  assert.equal(parseApprovals({ error: 'x' }), null)
})

test('bestEffort survives a throwing write and warns once per outage', () => {
  let fail = true
  const warned: unknown[] = []
  const w = bestEffort(() => { if (fail) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) }, (e) => warned.push(e))
  w(); w(); w()
  assert.equal(warned.length, 1)
  fail = false; w()
  fail = true; w()
  assert.equal(warned.length, 2)
})

test('pipeToLog: a failing log neither throws nor stalls the child', async () => {
  const { pipeToLog } = await import('../main/paths')
  const { EventEmitter } = await import('node:events')
  const { PassThrough } = await import('node:stream')
  const { createWriteStream, mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'pipe-'))
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() }) as any
  const log = createWriteStream(join(dir, 'x.log'))
  pipeToLog(child, log)
  log.destroy(Object.assign(new Error('x'), { code: 'ENOSPC' }))
  await new Promise((r) => setTimeout(r, 20))
  const line = 'x'.repeat(1023) + '\n'
  for (let i = 0; i < 1024; i++) if (!child.stdout.write(line)) await new Promise((r) => child.stdout.once('drain', r))
  child.emit('exit')
  child.stdout.end()
  rmSync(dir, { recursive: true, force: true })
})

test('tray state: needs > working > done > idle; halted is idle; short runs leave no done glyph', async () => {
  const { trayState, doneAfter, trayImageName } = await import('../main/trayState')
  const b = { halted: false, approvals: 0, working: 0, doneUntil: 0, now: 100 }
  assert.equal(trayState(b), 'idle')
  assert.equal(trayState({ ...b, working: 1 }), 'working')
  assert.equal(trayState({ ...b, working: 1, approvals: 2 }), 'needs')
  assert.equal(trayState({ ...b, doneUntil: 200 }), 'done')
  assert.equal(trayState({ ...b, doneUntil: 50 }), 'idle')
  assert.equal(trayState({ ...b, approvals: 1, halted: true }), 'idle')
  assert.equal(doneAfter(0, 5_000, 0), 0)
  assert.equal(doneAfter(0, 30_000, 0), 150_000)
  assert.equal(trayImageName('needs'), 'trayNeedsTemplate.png')
  assert.equal(badgeLabel(2, false), '2')
})
