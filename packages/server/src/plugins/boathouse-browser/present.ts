import type { Presentation } from '@boathouse/protocol'
import { canTrust, type Sensitive } from './policy.js'

/** An address keeps its host and the end of its path: the card cuts it to fit and puts the whole thing in a tooltip (the owner must see which page they approve). */
const shortUrl = (t: unknown) => { const s = String(t ?? ''); return s.length > 200 ? `${s.slice(0, 120)}…${s.slice(-70)}` : s }
const short = (t: unknown) => { const s = String(t ?? ''); return s.length > 24 ? `${s.slice(0, 24)}…` : s }
/** The element's own name (set by prepare, never by the model), one line and capped. A bare ref id means nothing to the owner. */
export const nameOf = (i: Record<string, unknown>): string => { const s = String(i._target ?? '').replace(/\s+/g, ' ').trim(); return s.length > 40 ? `${s.slice(0, 40)}…` : s }
/** What a fill puts where (set by prepare). */
export const filled = (i: Record<string, unknown>): { name: string; text: string }[] => (Array.isArray(i._fields) ? (i._fields as { name: string; text: string }[]) : [])
export const label = (i: Record<string, unknown>): string => {
  const n = nameOf(i)
  const at = n ? ` "${n}"` : Array.isArray(i.coordinate) ? ` (${i.coordinate.join(', ')})` : typeof i.x === 'number' && typeof i.y === 'number' ? ` at (${i.x}, ${i.y})` : ''
  switch (i.action) {
    case 'navigate': return `Open ${shortUrl(i.url)}`
    case 'tab_new': return i.url ? `New tab ${shortUrl(i.url)}` : 'New tab'
    case 'click': return `Click${at || ' an element'}`
    case 'type': return `${i.append ? 'Add' : 'Type'} "${short(i.text)}"${at ? ` into${at}` : ''}`
    case 'fill': return `Fill ${filled(i).length} fields`
    case 'key': return `Press ${short(i.keys)}`
    case 'take_owner_tab': return `Take over your ${String(i._site ?? 'site')} tab`
    case 'give_tab': return i._allowed === true ? 'Hand the tab back to you' : `Open ${String(i._site ?? 'this page')} for you`
    case 'tab_close': return 'Close a tab'
    case 'tab_switch': return 'Switch tabs'
    case 'request_login': return `Ask to use your ${String(i.site ?? '')} login`.replace('  ', ' ')
    case 'handoff': return `Hand over to the owner${i.reason ? ` (${String(i.reason)})` : ''}`
    case 'scroll': return `Scroll ${String(i.direction ?? 'down')}${at}`
    case 'hover': return `Hover over${at || ' an element'}`
    case 'select': return `Choose "${short(i.text)}" in${at || ' a menu'}`
    case 'drag': { const to = String(i._to ?? '').replace(/\s+/g, ' ').trim().slice(0, 40); return `Drag${at || ' an element'}${to ? ` onto "${to}"` : ''}` }
    case 'upload': return `Upload ${i._file ? `"${short(i._file)}"` : 'a file'}`
    case 'back': return 'Go back a page'
    case 'forward': return 'Go forward a page'
    case 'reload': return 'Reload the page'
    case 'preview_open': return 'Open a preview'
    case 'evaluate': return 'Run a script in the preview'
    case 'wait_for': return 'Wait for the page'
    case 'dialog': return i.accept === true ? `Accept a page dialog${at}` : 'Dismiss a page dialog'
    case 'console': return 'Read the page console'
    case 'status': return 'Check the tab'
    case 'recording_start': return 'Start recording the tab'
    case 'recording_stop': return 'Stop recording the tab'
    case 'resize': return `Resize the page to ${short(i.text)}`
    case 'appearance': return `Show the page in ${short(i.text)} colours`
    default: return String(i.action)
  }
}

const note = (i: Record<string, unknown>): string | undefined => [
  i._sensitive && `This looks like a ${i._sensitive === 'password' ? 'password field' : `${i._sensitive as Sensitive} action`}; it always asks, even on Act on its own or on a trusted site.`,
  i._allowed === false && canTrust(i._site as string) && `Trusting ${String(i._site)} for good covers only that site in the Bot's browser, plus its subdomains in web fetch and search. Remove it in Settings.`,
].filter(Boolean).join(' ') || undefined

/** The approval card for a browser step. `opens` words what a grant lets the run open, so a tool with narrower grants (browse) promises only what it will honour. */
export function presentBrowser(i: Record<string, unknown>, o: { taskGrantable?: boolean; opens?: string }): Presentation {
  return {
    title: "Use the Bot's browser?",
    fields: [{ label: 'Action', value: label(i) }, ...filled(i).map((f) => ({ label: f.name.slice(0, 40) || 'Field', value: short(f.text) })), ...(i._site ? [{ label: 'Site', value: String(i._site) }] : []),
      // Only when approving really mints a usable grant (not Ask, blocked, tainted, sensitive): never promise what the gate won't honour.
      ...(o.taskGrantable && !i._sensitive && typeof i._host === 'string' && i._host ? [{ label: 'If approved', value: `For this task only, it can also scroll, read, ${o.opens ?? 'open pages'} and use navigation keys on ${i._host}. Clicks, sends, submits, purchases and form typing still ask. Ends with the task or Stop all.` }] : [])],
    warning: note(i),
  }
}
