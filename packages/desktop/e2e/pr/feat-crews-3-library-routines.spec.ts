import { expect, test } from '../fixtures'

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, {
    method,
    headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
  return r.json()
}

test('crew routines target the crew thread', async ({ env }) => {
  const crews = await call(env, 'GET', '/api/crews')
  const crew = crews.crews[0]
  expect(crew).toBeTruthy()
  const routine = await call(env, 'POST', '/api/routines', {
    agentId: crew.id, name: 'Crew check', prompt: 'Check the shared work.', trigger: { kind: 'webhook' },
  })
  expect(routine.agentId).toBe(crew.id)
  await call(env, 'POST', `/api/routines/${routine.id}/run`)
  await expect.poll(async () => {
    const thread = await call(env, 'GET', `/api/agents/${crew.id}/transcript`)
    return thread.entries.some((entry: { body: { kind: string; text?: string; initiator?: string } }) => entry.body.kind === 'user_message' && entry.body.text === 'Check the shared work.' && entry.body.initiator === 'routine')
  }).toBe(true)
  await call(env, 'DELETE', `/api/routines/${routine.id}`)
})
