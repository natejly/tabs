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

test('a renamed crew keeps its routine target', async ({ env }) => {
  const state = await call(env, 'GET', '/api/crews') as { crews: { id: string; name: string }[] }
  const crew = state.crews[0]!
  const routine = await call(env, 'POST', '/api/routines', {
    agentId: crew.id, name: 'Crew check', prompt: 'Check the shared work.', trigger: { kind: 'webhook' },
  })
  try {
    await call(env, 'PATCH', `/api/crews/${crew.id}`, { name: 'Renamed crew' })
    const routines = await call(env, 'GET', `/api/routines?agentId=${crew.id}`)
    expect(routines).toContainEqual(expect.objectContaining({ id: routine.id, agentId: crew.id }))
  } finally {
    await call(env, 'PATCH', `/api/crews/${crew.id}`, { name: crew.name })
    await call(env, 'DELETE', `/api/routines/${routine.id}`)
  }
})
