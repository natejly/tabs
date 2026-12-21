import { test } from 'node:test'
import assert from 'node:assert/strict'
import { railTime } from '../renderer/src/lib/railTime'

const now = new Date(2026, 11, 19, 15, 0).getTime()
const sp = (x: string) => x.replace(/\s/g, ' ') // ICU writes a narrow no-break space before AM
test('railTime', () => {
  assert.equal(railTime(undefined, now), '')
  assert.equal(sp(railTime(new Date(2026, 11, 19, 9, 5).getTime(), now)), '9:05 AM')
  assert.equal(sp(railTime(new Date(2026, 11, 19, 0, 30).getTime(), now)), '12:30 AM')
  assert.equal(railTime(new Date(2026, 11, 18, 23, 0).getTime(), now), 'Yesterday')
  assert.equal(railTime(new Date(2026, 11, 15, 12, 0).getTime(), now), 'Tuesday')
  assert.equal(railTime(new Date(2026, 11, 1, 12, 0).getTime(), now), '12/1/26')
})
