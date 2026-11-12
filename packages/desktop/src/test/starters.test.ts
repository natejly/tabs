import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startersFor } from '../renderer/src/lib/starters'
import { BOT_TEMPLATES } from '../renderer/src/lib/templates'

const GENERIC = ['Summarize a web page', 'Plan my week', 'Write a script for me', 'Check something on my Mac']

test('starters follow this Bot’s role and plugins, not a shared list', () => {
  const code = startersFor({ name: 'Coder', role: 'Writes and fixes code', plugins: ['claude-code', 'google'], instructions: 'Debugging the repo. Also mention email once.' })
  const mail = startersFor({ name: 'Inbox Pilot', role: 'Inbox helper', plugins: ['google'], instructions: 'Keep the inbox tidy' })
  const cal = startersFor({ name: 'Cal', role: 'Calendar', plugins: ['google'], instructions: 'Keep the schedule' })
  assert.deepEqual(code, ['Fix a bug in this repo', 'Explain how this code works', 'Write a test for the change'])
  assert.deepEqual(mail, ['Summarize unread email', 'Draft a reply I can send', 'Find a thread from this week'])
  assert.deepEqual(cal, ['What is on my calendar today', 'Find a time that works', 'Draft an agenda for the next meeting'])
  assert.ok(code.every((t) => !mail.includes(t) && !cal.includes(t)))
  assert.ok(mail.every((t) => !code.includes(t)))
  for (const g of GENERIC) {
    assert.ok(!code.includes(g))
    assert.ok(!mail.includes(g))
  }
})

test('an enabled tool is enough, and an unmatched Bot stays on its own role', () => {
  assert.equal(startersFor({ name: 'Repo', plugins: ['code'] })[0], 'Fix a bug in this repo')
  const books = startersFor({ name: 'Ledger', role: 'Keeps the books', instructions: 'Track invoices' })
  assert.equal(books.length, 3)
  assert.ok(books.every((t) => t.includes('Keeps the books')))
  assert.ok(GENERIC.every((g) => !books.includes(g)))
})

test('preset templates each get their own empty-chat tasks', () => {
  const by = (id: string) => {
    const input = BOT_TEMPLATES.find((t) => t.id === id)!.input
    return { name: input.name ?? id, role: input.role, instructions: input.instructions, plugins: input.plugins, skills: input.skills }
  }
  assert.deepEqual(startersFor(by('coding')), ['Fix a bug in this repo', 'Explain how this code works', 'Write a test for the change'])
  assert.deepEqual(startersFor(by('inbox')), ['Summarize unread email', 'Draft a reply I can send', 'Find a thread from this week'])
  assert.deepEqual(startersFor(by('research')), ['Look this up and summarize it', 'Compare two options for me', 'What changed about this recently'])
  assert.ok(!by('coding').skills?.length && !by('coding').plugins?.includes('coding'), 'the coding plugin and skill are gone')
  assert.ok(by('coding').plugins?.includes('claude-code'))
})
