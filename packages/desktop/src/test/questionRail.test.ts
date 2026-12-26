import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { plainText, railQuestions } from '../renderer/src/lib/questionRail'

const e = (entryId: string, body: object) => ({ entryId, body }) as unknown as Entry

test('the rail lists the owner\'s questions, each with the last reply before the next', () => {
  assert.deepEqual(railQuestions([
    e('hello', { kind: 'assistant_text', text: 'Hi' }),
    e('q1', { kind: 'user_message', initiator: 'user', text: 'One?' }),
    e('a1', { kind: 'assistant_text', text: 'Let me check.' }),
    e('a2', { kind: 'assistant_text', text: 'Yes.' }),
    e('r', { kind: 'user_message', initiator: 'routine', text: 'wake' }),
    e('b', { kind: 'user_message', initiator: 'user', from: { agentId: 'x' }, text: 'from a Bot' }),
    e('w', { kind: 'user_message', initiator: 'user', withdrawn: true, text: 'taken back' }),
    e('q2', { kind: 'user_message', initiator: 'user', text: '', attachments: [{ name: 'a.pdf' }] }),
  ]), [{ id: 'q1', q: 'One?', a: 'Yes.' }, { id: 'q2', q: 'a.pdf', a: '' }])
})

test('a preview is plain words', () => {
  assert.equal(plainText('## Plan\n\n- **Do** `npm i` then [read](http://x.test) it\n\n```sh\nrm -rf\n```\n| a | b |\n|---|---|\n> 2 < 3 and my_var'), 'Plan Do npm i then read it a b 2 < 3 and my_var')
})

test('a preview keeps the signs of a sum', () => {
  assert.equal(plainText('what is 5*12*2, or 2 * 3? **very** *much*, ***so***'), 'what is 5*12*2, or 2 * 3? very much, so')
})
