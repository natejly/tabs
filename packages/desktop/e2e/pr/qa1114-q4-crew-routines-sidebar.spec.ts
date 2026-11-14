import { expect, test } from '../fixtures'

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const response = await fetch(env.url + path, {
    method,
    headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`)
  return response.json()
}

test('crew routine pause toggle persists', async ({ env }) => {
  const { crews } = await call(env, 'GET', '/api/crews') as { crews: { id: string }[] }
  const crew = crews[0]!
  const routine = await call(env, 'POST', '/api/routines', {
    agentId: crew.id, name: 'Crew check', prompt: 'Check the shared work.', trigger: { kind: 'webhook' },
  })
  try {
    const paused = await call(env, 'PATCH', `/api/routines/${routine.id}`, { paused: true })
    expect(paused.state).toBe('paused')
    const resumed = await call(env, 'PATCH', `/api/routines/${routine.id}`, { paused: false })
    expect(resumed.state).toBe('active')
  } finally {
    await call(env, 'DELETE', `/api/routines/${routine.id}`)
  }
})
