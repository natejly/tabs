import { test, expect } from '../fixtures'

test('the phone does not get a realtime speech session', async ({ env }) => {
  const r = await fetch(`${env.url}/api/voice/realtime/session`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ voice: 'alloy' }),
  })
  expect(r.status).toBe(404)
})
