import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkIconPlan } from '../renderer/src/lib/linkicons/known'

const known = (href: string, id: string) => {
  const p = linkIconPlan(href)
  assert.equal(p?.kind, 'known', href)
  if (p?.kind !== 'known') return
  assert.equal(p.id, id, href)
  assert.match(p.src, new RegExp(`/${id}\\.svg$`), href)
  assert.equal(/^https?:/.test(p.src), false, href)
}

test('well-known hosts use a bundled icon', () => {
  known('https://mail.google.com/mail/u/0/', 'gmail')
  known('https://gmail.com/', 'gmail')
  known('https://calendar.google.com/calendar/u/0/r', 'gcal')
  known('https://drive.google.com/drive/my-drive', 'gdrive')
  known('https://docs.google.com/document/d/abc', 'gdocs')
  known('https://docs.google.com/spreadsheets/d/abc', 'gsheets')
  known('https://docs.google.com/presentation/d/abc', 'gslides')
  known('https://docs.google.com/', 'gdocs')
  known('https://meet.google.com/abc-defg-hij', 'gmeet')
  known('https://www.google.com/search?q=x', 'google')
  known('https://accounts.google.com/', 'google')
  known('https://chatgpt.com/c/1', 'openai')
  known('https://chat.openai.com/', 'openai')
  known('https://claude.ai/chat', 'claude')
  known('https://www.anthropic.com/', 'anthropic')
  known('https://cursor.com/agents', 'cursor')
  known('https://GitHub.com/natejly/boathouse', 'github')
  known('https://gist.github.com/x', 'github')
  known('https://app.slack.com/client', 'slack')
  known('https://www.notion.so/page', 'notion')
  known('https://linear.app/team', 'linear')
  known('https://www.figma.com/file/x', 'figma')
  known('https://youtu.be/abc', 'youtube')
  known('https://www.youtube.com/watch?v=x', 'youtube')
  known('https://x.com/user', 'x')
  known('https://twitter.com/user', 'x')
  known('https://www.linkedin.com/in/x', 'linkedin')
  known('https://us02web.zoom.us/j/1', 'zoom')
  known('https://www.apple.com/', 'apple')
  known('https://teams.microsoft.com/l/meetup', 'teams')
  known('https://outlook.office.com/mail/', 'outlook')
  known('https://outlook.live.com/mail/', 'outlook')
})

test('other http links fetch a favicon; meeting and boathouse links do not', () => {
  assert.deepEqual(linkIconPlan('https://example.com/a'), { kind: 'fetch', domain: 'example.com' })
  assert.deepEqual(linkIconPlan('http://127.0.0.1/x'), { kind: 'fetch', domain: '127.0.0.1' })
  for (const href of [undefined, 'meeting:abc?t=1', 'boathouse://connect/google', 'boathouse://chat/a', 'mailto:a@b.c', '/local']) {
    assert.equal(linkIconPlan(href), null, String(href))
  }
})
