import assert from 'node:assert/strict'
import { test } from 'node:test'
import { routineIntent } from '../feel.js'
import { PRODUCT_PROMPT } from '../prompt.js'
import { guideText } from '../plugins/core/guide.js'
import { followUp, promiseOf, worthReporting } from '../plugins/proactive/decide.js'

const NOW = Date.parse('2026-10-23T14:00:00Z')

test('eval: a watch or routine starts when the ask is clear, and a fuzzy ask is only an offer', () => {
  const yes = (s: string) => routineIntent(s, NOW, 'UTC')
  assert.equal(yes('keep an eye on the deploy')?.action, 'create')
  assert.equal(yes('keep an eye on the deploy')?.until, true)
  assert.equal(yes('let me know when the package arrives')?.action, 'create')
  assert.equal(yes('every morning, check the inbox')?.cron, '0 8 * * *')
  assert.equal(yes('remind me to call the bank at 3pm')?.action, 'create')
  assert.equal(yes('remind me to call the bank at 3pm')?.onceAt, NOW + 60 * 60_000)
  assert.equal(yes('maybe let me know when the build is green')?.action, 'offer')
  assert.equal(yes('maybe remind me at 9am to stretch')?.action, 'offer')
  assert.equal(yes('remind me sometime')?.action, 'offer')
  assert.equal(yes('What time is it?'), null)
})

test('eval: a promise becomes one follow-up, and filler is not a check-in', () => {
  const p = promiseOf("I'll check back when the PR lands", NOW)
  assert.equal(p?.what, 'the PR')
  assert.equal(p?.at, NOW + 60 * 60_000)
  assert.equal(promiseOf("I'll check back in 2 hours", NOW)?.at, NOW + 2 * 3_600_000)
  // NOW is Friday 10 AM in New York: a named day lands on that day, on the owner's clock, never an hour from now
  const at = (s: string) => promiseOf(s, NOW, 'America/New_York')?.at
  assert.equal(at("I'll check back Thursday"), Date.parse('2026-10-29T13:00:00Z'))
  assert.equal(at("I'll check back tomorrow at 3pm"), Date.parse('2026-10-24T19:00:00Z'))
  assert.equal(at("I'll follow up in 3 days"), NOW + 3 * 86_400_000)
  assert.equal(at("I'll remind you tonight"), Date.parse('2026-10-23T23:00:00Z'))
  assert.equal(at("I'll remind you if it comes up"), undefined)
  for (const s of ["I'll also remind you tomorrow at 3pm", "I'll remind you tomorrow at 3 p.m.", "I'll remind you tomorrow at 3:00 p.m. to call"]) assert.equal(at(s), Date.parse('2026-10-24T19:00:00Z'), s)
  assert.equal(promiseOf("I'll act once the build finishes", NOW)?.what, 'the build')
  assert.equal(promiseOf('Sure, I can do that.'), null)
  assert.equal(promiseOf('Should I check back later?'), null)
  assert.equal(worthReporting('Still working.'), false)
  assert.equal(worthReporting('No change.'), false)
  assert.equal(worthReporting('Let me check the other file.'), false)
  assert.equal(worthReporting(''), false)
  assert.equal(worthReporting('Blocked: the tests failed.'), true)
  assert.equal(worthReporting('Need you to pick a branch.'), true)
  assert.equal(worthReporting('The package arrived.'), true)
})

test('eval: one grounded next step, and a morning with nothing posts nothing', () => {
  const offer = followUp('run the changelog weekly', 'All set, merged.')
  assert.equal(offer?.cron, '0 9 * * 1')
  assert.match(offer?.reason ?? '', /changelog/)
  assert.equal(followUp('run the changelog again next time', 'All set, merged.'), null) // a redo, not a schedule
  assert.equal(followUp('fix the login bug', 'All set, merged.'), null)
  assert.equal(followUp('every morning check the inbox', 'Done, shipped.'), null)
  assert.equal(followUp('run it again', 'Not done, waiting on the tests.'), null)
})

test('eval: the coding skill and the context guidance name these behaviors', () => {
  assert.match(PRODUCT_PROMPT, /No filler updates/)
  assert.match(PRODUCT_PROMPT, /scheduled follow-up/)
  assert.match(PRODUCT_PROMPT, /create the routine and say so/)
  assert.match(guideText(), /daily brief/i)
  assert.match(guideText(), /waiting on you/i)
})
