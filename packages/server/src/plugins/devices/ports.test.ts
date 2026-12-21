import assert from 'node:assert/strict'
import net from 'node:net'
import { test } from 'node:test'
import { WebSocket, WebSocketServer } from 'ws'
import type { Ctx } from '../../ctx.js'
import { listenForward, mayTunnel, offered, pipeSocket } from './ports.js'

test('a forwarded local port reaches the far end through the WebSocket and back', async () => {
  // Far end: a WebSocket server standing in for the peer's tunnel, wired to a TCP echo server like the host does.
  const echo = net.createServer((s) => s.pipe(s)).listen(0, '127.0.0.1')
  await new Promise((r) => echo.once('listening', r))
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((r) => wss.once('listening', r))
  wss.on('connection', (ws) => pipeSocket(net.connect((echo.address() as net.AddressInfo).port, '127.0.0.1'), ws))
  const { server, localPort } = await listenForward(() => new Promise((res, rej) => { const ws = new WebSocket(`ws://127.0.0.1:${(wss.address() as net.AddressInfo).port}`); ws.once('open', () => res(ws)); ws.once('error', rej) }))
  try {
    const got = await new Promise<string>((resolve) => { const c = net.connect(localPort, '127.0.0.1', () => c.write('ping')); c.once('data', (d) => { resolve(String(d)); c.destroy() }) })
    assert.equal(got, 'ping')
  } finally { server.close(); wss.close(); echo.close() }
})

test('nothing is offered to a linked server unless Port forwarding is on, and only name and folder name leave', () => {
  const scan = () => [{ port: 5173, name: 'node', cwd: '/Users/x/secret/app' }]
  const ctx = (v: string) => ({ settings: { pluginSetting: () => v } }) as unknown as Ctx
  assert.deepEqual(offered(ctx('off'), scan), [])
  assert.deepEqual(offered(ctx('on'), scan), [{ port: 5173, name: 'node', folder: 'app' }])
})

test('a typed port is tunnelled only with Any port on, from 1024 up; listed dev servers also with Dev servers only', () => {
  const listed = [{ port: 5173, name: 'node' }]
  const ctx = (v: string) => ({ settings: { pluginSetting: () => v } }) as unknown as Ctx
  assert.equal(mayTunnel(ctx('off'), 5173, listed), false)
  assert.equal(mayTunnel(ctx('on'), 5173, listed), true)
  assert.equal(mayTunnel(ctx('on'), 8080, listed), false)
  assert.equal(mayTunnel(ctx('any'), 8080, listed), true)
  assert.equal(mayTunnel(ctx('any'), 22, listed), false)
})
