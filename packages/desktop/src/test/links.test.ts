import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { externalAllowed, externalDetail, externalRemembers, isOpenableExternally, isPromptableExternally, promptableScheme, withExternalAllowed } from '../main/external'
import { argvTargets, osHtmlFile, osLinkTarget, parseDraftLink, parseSigninLink } from '../main/links'
import { osTarget, promptLink } from '../renderer/src/lib/osLink'
import { linkText } from '../renderer/src/lib/startLink'

describe('external app links', () => {
  it('offers known app schemes, never script or file schemes', () => {
    assert.equal(promptableScheme('zoommtg://zoom.us/join?confno=1'), 'zoommtg')
    for (const u of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'ssh://host', 'nope']) assert.equal(isPromptableExternally(u), false)
  })
  it('keeps the open-without-asking allowlist as it was', () => {
    assert.equal(isOpenableExternally('zoommtg://x'), false)
    assert.equal(isOpenableExternally('mailto:a@b.c'), true)
  })
  it('remembers per scheme and site only', () => {
    const a = withExternalAllowed({}, 'zoommtg', 'zoom.us')
    assert.equal(externalAllowed(a, 'zoommtg', 'zoom.us'), true)
    assert.equal(externalAllowed(a, 'slack', 'zoom.us'), false)
    assert.equal(externalAllowed(a, 'zoommtg', 'evil.com'), false)
    assert.deepEqual(withExternalAllowed({}, 'zoommtg', null), {})
  })
})

describe('external app links: editor schemes and gestures (sec-1-05, sec-2-04)', () => {
  it('vscode, cursor and obsidian are never remembered, even from an old or hand-edited list', () => {
    for (const sc of ['vscode', 'cursor', 'obsidian']) {
      assert.equal(externalRemembers(sc), false)
      assert.deepEqual(withExternalAllowed({}, sc, 'https://x.example'), {})
      assert.equal(externalAllowed({ [sc]: ['https://x.example'] }, sc, 'https://x.example'), false)
    }
    assert.equal(externalRemembers('zoommtg'), true)
  })
  it('a remembered answer is per origin: another subdomain, port or scheme does not match', () => {
    const a = withExternalAllowed({}, 'zoommtg', 'https://zoom.us')
    assert.equal(externalAllowed(a, 'zoommtg', 'https://zoom.us'), true)
    for (const o of ['https://evil.zoom.us', 'http://zoom.us', 'https://zoom.us:8443', 'zoom.us']) assert.equal(externalAllowed(a, 'zoommtg', o), false, o)
  })
  it('an editor link is shown whole, one too long to read is refused, other links are cut at 200', () => {
    const u = 'vscode://vscode.git/clone?url=' + 'a'.repeat(500)
    assert.equal(externalDetail('vscode', u), u)
    assert.equal(externalDetail('cursor', 'cursor://x/' + 'a'.repeat(2500)), null)
    assert.equal(externalDetail('slack', 'slack://' + 'a'.repeat(500))!.length, 200)
  })
  it('navigation and redirects reach the prompt only through a spent user gesture', () => {
    const src = readFileSync(new URL('../main/web.ts', import.meta.url), 'utf8')
    assert.match(src, /isPromptableExternally\(url\) && !isBotSession\(wc\.session\) && takeGesture\(wc\)\) confirmExternal/)
    const dlg = readFileSync(new URL('../main/pageDialogs.ts', import.meta.url), 'utf8')
    assert.match(dlg, /!isGuestHanded\(wc\.id\) && externalAllowed/)
  })
})

describe('links from the OS', () => {
  it('routes web links, drafts and sign-in returns', () => {
    assert.equal(osLinkTarget('https://example.com/a'), 'link:https://example.com/a')
    assert.equal(osLinkTarget('javascript:1'), null)
    assert.equal(osLinkTarget('boathouse://signin?provider=codex'), 'signin:codex')
    assert.equal(osLinkTarget('boathouse://thread/bot-1/s_2'), 'code:bot-1/s_2')
    assert.equal(osLinkTarget('boathouse://thread/bot-1'), null)
    assert.equal(osLinkTarget('boathouse://signin/done'), 'signin:done')
    assert.equal(parseSigninLink('boathouse://signin?provider=../x'), undefined)
  })
  it('a draft link only fills text: invisible characters go, length is capped', () => {
    const d = parseDraftLink('boathouse://draft?text=' + encodeURIComponent('hi‮you​') + '&agent=bot-1')!
    assert.deepEqual(d, { text: 'hiyou', agentId: 'bot-1', stripped: true })
    assert.equal(parseDraftLink('boathouse://draft?text=' + 'a'.repeat(9000))!.text.length, 8000)
    assert.equal(parseDraftLink('boathouse://draft?text=%20'), undefined)
  })
  it('draft targets survive the trip to the renderer, colons included', () => {
    const link = promptLink('fix: the bug\nplease', 'b1')
    const t = osTarget(osLinkTarget(link)!)
    assert.deepEqual(t, { kind: 'draft', text: 'fix: the bug\nplease', agentId: 'b1', stripped: false })
  })
  it('opens only absolute html files', () => {
    assert.equal(osHtmlFile('/Users/a/x.html'), '/Users/a/x.html')
    assert.equal(osHtmlFile('x.html'), null)
    assert.equal(osHtmlFile('/a/b.txt'), null)
  })
})

describe('links on the command line (Linux)', () => {
  it('takes Tabs links and local HTML files, never switches, scripts or web addresses', () => {
    assert.deepEqual(argvTargets(['--no-sandbox', '.', '/x/main.js', 'boathouse://code/a/b', 'file:///tmp/a%20b.html', '/tmp/c.htm', 'https://x.example/p.html', 'file://otherhost/p.html', '--url=boathouse://join?v=1']), { links: ['boathouse://code/a/b'], files: ['/tmp/a b.html', '/tmp/c.htm'] })
  })
})

it('a prompt link may name a project, model and pull request, and nothing that changes permissions', () => {
  const link = promptLink('review it', 'b1', { repo: 'tabs', model: 'opus', pr: 'https://github.com/o/r/pull/7' })
  const got = osTarget(osLinkTarget(link + '&mode=skip&branch=x')!)
  assert.deepEqual(got, { kind: 'draft', stripped: false, agentId: 'b1', text: 'review it', start: { repo: 'tabs', model: 'opus', pr: 'https://github.com/o/r/pull/7' } })
  assert.equal(parseDraftLink('boathouse://draft?text=a&pr=https://evil.test/pull/1&model=%3Cb%3E')!.start, undefined)
  assert.equal(linkText('typed', { text: 'review it', pr: 'https://github.com/o/r/pull/7' }), 'typed\n\nreview it\n\nPull request: https://github.com/o/r/pull/7')
})
