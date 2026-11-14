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

test('crew settings and layout endpoints support iPhone editing', async ({ env }) => {
  const state = await call(env, 'GET', '/api/crews')
  const crew = state.crews[0]
  expect(crew).toBeTruthy()
  const other = await call(env, 'POST', '/api/crews', { name: 'Phone reorder' })
  try {
    const renamed = await call(env, 'PATCH', `/api/crews/${crew.id}`, {
      name: 'Phone crew',
      instructions: 'Edited on iPhone.',
      memberIds: crew.memberIds.slice(0, 1),
    })
    expect(renamed.name).toBe('Phone crew')
    expect(renamed.instructions).toBe('Edited on iPhone.')

    const current = await call(env, 'GET', '/api/crews')
    const layout = { ...current.layout, order: current.layout.order.map((id: string) => id === crew.id ? other.id : id === other.id ? crew.id : id) }
    const saved = await call(env, 'PUT', '/api/crews/layout', layout)
    expect(saved.layout.order.indexOf(crew.id)).toBeGreaterThan(saved.layout.order.indexOf(other.id))
  } finally {
    await call(env, 'PATCH', `/api/crews/${crew.id}`, { name: crew.name, instructions: crew.instructions, memberIds: crew.memberIds })
    await call(env, 'PUT', '/api/crews/layout', state.layout)
    await call(env, 'DELETE', `/api/crews/${other.id}?files=delete`)
  }
})
