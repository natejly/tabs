import type { ChromeWebShare } from '@boathouse/protocol'
import { siteOfUrl } from '../../../shared/webUrl'
import { api } from '../api'
import { pageUpload } from './pageContext'
import { canShareLogin, HAND_TASK_DEFAULT } from './webTab'

/**
 * Hand a page to a Bot, and take it back. One helper for every entry point (the toolbar's Hand to, dragging the page onto a Bot, the "@ this page" chip).
 *
 * The task is typed by the owner, so it is sent as the owner's own message in the Bot's Main chat (POST /api/sendPrompt: owner-authored, never wrapped as another Bot's).
 * The page rides as a web attachment (address and title only): the server marks it untrusted, so a Bot that reads it is tainted like for any page.
 * Passwords never take part: only the one site's cookies move, copied in desktop main (never through this module) and only when `shareLogin` is on for a non-sensitive site.
 */
export interface HandOffPage { url: string; title?: string }
export interface HandOffDeps {
  /** Copy this page's site login into the Bot's browser (desktop main). */
  share(botId: string, url: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Post the task as the owner's message with the page attached. */
  send(botId: string, text: string, page: HandOffPage): Promise<unknown>
  /** Show the page as the Bot's view (the caller owns the tab or Stage change). */
  move?(botId: string, url: string): void | Promise<void>
  toast?(message: string): void
}
export interface HandOffResult { shared: boolean; task: string }

export const taskOf = (task: string): string => task.trim() || HAND_TASK_DEFAULT

export async function handOffWith(d: HandOffDeps, page: HandOffPage, botId: string, task: string, shareLogin: boolean, botName = 'The Bot'): Promise<HandOffResult> {
  const site = siteOfUrl(page.url)
  const text = taskOf(task)
  let shared = false
  if (shareLogin && canShareLogin(site)) { // the sensitive-site refusal holds here, whatever the caller asked for
    const r = await d.share(botId, page.url).catch(() => ({ ok: false as const, error: 'The login was not shared.' }))
    shared = r.ok
    if (!r.ok) d.toast?.(`${r.error} ${botName} opens the page without your login.`)
  }
  await d.move?.(botId, page.url)
  await d.send(botId, text, page)
  return { shared, task: text }
}

const realDeps = (o: Pick<HandOffDeps, 'move' | 'toast'>): HandOffDeps => ({
  ...o,
  share: (botId, url) => window.desktop.web!.share(botId, url),
  send: async (botId, text, page) => {
    const up = pageUpload({ title: page.title ?? '', url: page.url })! // address and title, never the page text
    const ref = await api.uploadAttachment(botId, new File([up.file.body], up.file.name, { type: 'text/plain' }), undefined, up.web)
    return api.sendPrompt(botId, text, undefined, [ref.id])
  },
})

/** `handOff(pageRef, botId, task, shareLogin)`: PR A's toolbar, drag-onto-rail and "@ this page" call this. `move` swaps the page into the Bot's view. */
export const handOff = (page: HandOffPage, botId: string, task: string, shareLogin: boolean, o: Pick<HandOffDeps, 'move' | 'toast'> & { botName?: string } = {}): Promise<HandOffResult> =>
  handOffWith(realDeps(o), page, botId, task, shareLogin, o.botName)

/** "@this page find a cheaper flight" -> the task after the mention, or null when the text is not a page hand-off. */
export function thisPageTask(text: string): string | null {
  const m = /^\s*@\s?this page\b[\s,:-]*([\s\S]*)$/i.exec(text)
  return m ? m[1]!.trim() : null
}

export interface TakeBackDeps {
  /** Copy the Bot browser's cookies for the site back into the owner's session (desktop main). */
  take(botId: string, url: string): Promise<unknown>
  shares(site: string): Promise<ChromeWebShare[]>
  revoke(id: string): Promise<unknown>
  toast?(message: string): void
}
/** Take back: the login (a refreshed one is kept) returns first, then this Bot's share of the site is revoked so it no longer has it. */
export async function takeBackWith(d: TakeBackDeps, botId: string, url: string): Promise<ChromeWebShare[]> {
  await d.take(botId, url).catch(() => 0)
  const site = siteOfUrl(url)
  const mine = site ? (await d.shares(site).catch(() => [] as ChromeWebShare[])).filter((s) => s.agentId === botId) : []
  const gone: ChromeWebShare[] = []
  for (const s of mine) { try { await d.revoke(s.id); gone.push(s) } catch { /* the Settings list still shows it, to revoke by hand */ } }
  if (gone[0]) d.toast?.(`${gone[0].agentName} no longer has your login for ${gone[0].site}`)
  return gone
}
export const takeBack = (botId: string, url: string, toast?: (m: string) => void): Promise<ChromeWebShare[]> =>
  takeBackWith({ take: (b, u) => window.desktop.web?.take(b, u) ?? Promise.resolve(0), shares: (s) => api.chromeWebShared(s), revoke: (id) => api.chromeRevoke(id), ...(toast ? { toast } : {}) }, botId, url)
