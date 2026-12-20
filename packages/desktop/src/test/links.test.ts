import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { externalAllowed, isOpenableExternally, isPromptableExternally, promptableScheme, withExternalAllowed } from '../main/external'
import { osHtmlFile, osLinkTarget, parseDraftLink, parseSigninLink } from '../main/links'
import { osTarget, promptLink } from '../renderer/src/lib/osLink'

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

describe('links from the OS', () => {
  it('routes web links, drafts and sign-in returns', () => {
    assert.equal(osLinkTarget('https://example.com/a'), 'link:https://example.com/a')
    assert.equal(osLinkTarget('javascript:1'), null)
    assert.equal(osLinkTarget('boathouse://signin?provider=codex'), 'signin:codex')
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
