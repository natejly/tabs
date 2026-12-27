import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { effective, rebind, SCRIPT_COMMAND } from '../shared/keybindings'
import { linkTarget } from '../renderer/src/plugins/claude-code/tab/linkTarget'
import { PlainMarkdown } from '../renderer/src/plugins/claude-code/tab/PlainMarkdown'
import { FileLinkCtx } from '../renderer/src/components/fileLinkEnv'

test('a link is a web page, a file of the session, or nothing', () => {
  assert.deepEqual(linkTarget('https://example.com/a?b=1', '/repo'), { kind: 'web', url: 'https://example.com/a?b=1' })
  assert.deepEqual(linkTarget('/repo/src/a.ts#L12', '/repo'), { kind: 'file', rel: 'src/a.ts', line: 12 })
  assert.deepEqual(linkTarget('src/a.ts:4', '/repo'), { kind: 'file', rel: 'src/a.ts', line: 4 })
  assert.deepEqual(linkTarget('src/', '/repo'), { kind: 'file', rel: 'src' })
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '/etc/passwd', '/repo/../etc/passwd', '../x/y.ts', '//evil.example/a', 'mailto:a@b.c']) assert.equal(linkTarget(bad, '/repo'), null, bad)
  assert.equal(linkTarget('src/a.ts', undefined), null)
})

test('a reply draws file and web links as controls, with the web address visible and nothing fetched', () => {
  const env = { cwd: '/repo', openFile: () => {}, openTab: () => {} }
  const text = '[the file](src/a.ts:4) and [docs](https://example.com/d) and [bad](javascript:alert(1)) ![p](https://example.com/p.png)'
  const html = renderToStaticMarkup(createElement(FileLinkCtx.Provider, { value: env }, createElement(PlainMarkdown, { text })))
  assert.match(html, /<button[^>]*title="src\/a\.ts:4"[^>]*>.*the file/)
  assert.match(html, /<button[^>]*title="https:\/\/example\.com\/d"/)
  assert.ok(html.includes('(https://example.com/d)'))
  assert.ok(!html.includes('javascript:'))
  assert.ok(!/<img|<a /.test(html))
})

test('a project action can be bound to a key: unbound until the owner picks one', () => {
  assert.equal(effective([])['script.dev-server.run'], undefined)
  const rules = rebind([], 'script.dev-server.run', 'Mod+Alt+Shift+1')
  assert.equal(effective(rules)['script.dev-server.run']?.key, 'Mod+Alt+Shift+1')
  assert.equal(effective(rebind(rules, 'script.dev-server.run', undefined))['script.dev-server.run'], undefined)
  assert.equal(SCRIPT_COMMAND.exec('script.dev-server.run')?.[1], 'dev-server')
})
