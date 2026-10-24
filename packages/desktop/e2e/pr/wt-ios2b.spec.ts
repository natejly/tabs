import { test, expect } from '../fixtures'

test('a hands-free session token is not the OpenAI key', async ({ env }) => {
  const r = await fetch(`${env.url}/api/voice/realtime/session`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ voice: 'alloy' }),
  })
  expect(r.status).toBe(200)
  const j = await r.json()
  expect(j.token).toBe('ek_mock')
  expect(String(j.url)).toContain('wss://')
  expect(JSON.stringify(j)).not.toContain('sk-')
})
