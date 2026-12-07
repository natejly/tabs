import { registrableDomain } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import * as B from './session.js'
import { secretsFor } from './vault.js'

/**
 * The sign-in fill for a Bot's browser on the server. When the page the Bot is about to read is a sign-in form for an origin the owner copied a password for, the
 * server fills the empty username and password fields itself, in an isolated world of that page (so a page script cannot hook the setters), and never submits: the Bot
 * still clicks "Sign in" under the usual approval rules. The password goes from the vault to the browser in one CDP command and nowhere else: not a return value,
 * a step, a log or the audit (those carry the site only). The Bot's own tools have no way to read an input's value, and the page snapshot shows a password field masked.
 * Only exact origin matches fill (https, or a loopback address for local testing); a sensitive site fills only when the owner confirmed it when copying (the vault holds nothing otherwise).
 */
const FIND = `const vis=(e)=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'};
const pw=[...document.querySelectorAll('input[type=password]')].find((e)=>!e.disabled&&!e.readOnly&&vis(e)&&!e.value);`
/** Is there an empty password field to fill? Carries no secret, so a page with nothing to fill never has one sent to it. */
const PROBE = `(()=>{${FIND}return !!pw})()`
const FILL = (c: { u: string; p: string }) => `(()=>{const c=${JSON.stringify(c)};${FIND}
if(!pw)return 'none';
const set=(e,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))};
const user=[...(pw.form||document).querySelectorAll('input')].filter((e)=>e!==pw&&!e.disabled&&!e.readOnly&&vis(e)&&/^(text|email|tel|)$/i.test(e.getAttribute('type')||'')&&(pw.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_PRECEDING)).pop();
if(user&&!user.value&&c.u)set(user,c.u);
set(pw,c.p);return 'filled'})()`

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
/** The origin a fill may match for this address: https, or http on a loopback host. */
export function fillOrigin(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) ? u.origin : undefined
  } catch { return undefined }
}

/** Fills the sign-in form on this tab if the Bot has a password for its origin. Never throws: a page that cannot be filled is just not filled. */
export async function fillSignIn(ctx: Ctx, s: B.Session, targetId: string): Promise<boolean> {
  if (s.l.desktop) return false // a tab in the owner's app: the owner's own autofill rules apply, and a Bot's tab is never filled there
  try {
    const t = (await B.pages(s)).find((p) => p.targetId === targetId)
    const origin = fillOrigin(t?.url)
    if (!origin) return false
    const host = new URL(origin).hostname
    if (!secretsFor(ctx, s.agentId, origin).length) return false
    const sid = await B.sidOf(s, targetId)
    const tree = await s.cdp.send('Page.getFrameTree', {}, sid) as { frameTree?: { frame?: { id?: string } } }
    const frameId = tree.frameTree?.frame?.id
    if (!frameId) return false
    const world = await s.cdp.send('Page.createIsolatedWorld', { frameId, worldName: 'boathouse-signin' }, sid) as { executionContextId?: number }
    if (world.executionContextId === undefined) return false
    const probe = await s.cdp.send('Runtime.evaluate', { expression: PROBE, contextId: world.executionContextId, returnByValue: true }, sid) as { result?: { value?: unknown } }
    if (probe.result?.value !== true) return false
    const creds = secretsFor(ctx, s.agentId, origin)
    const first = creds[0]
    if (!first) return false
    const r = await s.cdp.send('Runtime.evaluate', { expression: FILL({ u: first.username, p: first.password }), contextId: world.executionContextId, returnByValue: true }, sid) as { result?: { value?: unknown } }
    for (const c of creds) c.password = ''
    if (r.result?.value !== 'filled') return false
    ctx.audit.log('browser_login_fill', s.agentId, { agentId: s.agentId, site: registrableDomain(host) }) // the site only
    return true
  } catch { return false }
}
