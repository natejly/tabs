import { expect, test } from '../fixtures'

// Paired devices cannot delete/merge a Bot or purge a crew's files; a refused re-pair keeps its code.
test('device gates and re-pair keep the code', async ({ env }) => {
  const owner = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
    fetch(env.url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const pair = async (machineId?: string, code?: string) => {
    code ??= ((await (await call('POST', '/api/devices/pair/start', owner, { url: env.url, phone: true })).json()) as { code: string }).code
    return { code, res: await call('POST', '/pair/complete', { 'content-type': 'application/json' }, { code, label: 'Phone', platform: 'ios', ...(machineId ? { machineId } : {}) }) }
  }
  const pairAs = async (platform: string) => {
    const code = ((await (await call('POST', '/api/devices/pair/start', owner, { url: env.url })).json()) as { code: string }).code
    const r = await call('POST', '/pair/complete', { 'content-type': 'application/json' }, { code, label: platform, platform })
    expect(r.status).toBe(200)
    const j = (await r.json()) as { deviceId: string; deviceToken: string }
    return { id: j.deviceId, h: { authorization: `Bearer ${j.deviceToken}`, 'content-type': 'application/json' } }
  }
  const { res } = await pair()
  expect(res.status).toBe(200)
  const { deviceId, deviceToken } = (await res.json()) as { deviceId: string; deviceToken: string }
  const dev = { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' } // ios
  const web = await pairAs('web'), tg = await pairAs('telegram'), mac = await pairAs('darwin')
  const mk = async (name: string) => ((await (await call('POST', '/api/agents', owner, { name })).json()) as { id: string }).id
  const a = await mk('Gate A'), b = await mk('Gate B'), c = await mk('Gate C'), d = await mk('Gate D')

  for (const x of [web, tg]) {
    expect((await call('DELETE', `/api/agents/${a}`, x.h)).status).toBe(403)
    expect((await call('POST', `/api/agents/${a}/merge`, x.h, { into: b })).status).toBe(403)
  }
  expect((await call('POST', `/api/agents/${a}/archive`, dev, { archived: true })).status).toBe(200) // chat-level, still open to the phone
  expect((await call('POST', `/api/agents/${a}/archive`, owner, { archived: false })).status).toBe(200)
  expect((await call('POST', `/api/agents/${a}/merge`, dev, { into: b })).status).toBe(200) // ios app client
  expect((await call('DELETE', `/api/agents/${a}`, mac.h)).status).toBe(200) // darwin app client
  expect((await call('POST', `/api/agents/${c}/merge`, owner, { into: b })).status).toBe(200)
  for (const id of [b, c, d]) expect((await call('DELETE', `/api/agents/${id}`, owner)).status).toBe(200)

  // a live device id: refused with 409, and the same code still pairs another one
  const dup = await pair(deviceId)
  expect(dup.res.status).toBe(409)
  expect((await pair('e2e-other', dup.code)).res.status).toBe(200)
  await call('DELETE', '/api/devices/e2e-other', owner)
  await call('DELETE', `/api/devices/${deviceId}`, owner)
})
