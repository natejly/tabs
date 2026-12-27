import { STAGE_LAYOUTS } from '@boathouse/protocol'
import { S, type ToolDef } from '../../tools/types.js'
import { find as findCanvas } from '../canvas/tools.js'
import { pickSession } from '../claude-code/intent.js'
import { find as findFile } from '../files/tools.js'
import type { PluginManifest } from '../types.js'
import { isSessionView, panelTab, publishTab, sessionTab } from './open.js'
import { tabRoutes } from './tabs.js'

const WHAT = ['file', 'page', 'session', 'diff', 'terminal', 'files', 'pull_request', 'panel', 'open_tab', 'layout'] as const
const strOf = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

const showTab: ToolDef = {
  name: 'show_tab',
  description: 'Open something as a tab beside the chat, so the owner sees it: one of your files, a page (canvas) you made, a coding session or its diff, terminal, files or pull request, or a panel. It can also switch to a tab that is already open (web pages too), put two side by side, and arrange the window. When the owner asks you to show them a document, code or anything else listed here, open it with this instead of pasting it. For a website that is not open yet use the browser tool. It does not replace saying what it is.',
  properties: {
    what: { type: 'string', enum: [...WHAT], description: 'What to open' },
    ref: S('file: its path or id. page: the canvas id. session views: the session, by id or words of its title (default: the live one). panel: Library, Computer, Coding or Details. open_tab: words of the open tab\'s title or address. layout: chat (chat only), split (chat and tabs) or full (tabs only).'),
    split: { type: 'boolean', description: 'Show it side by side with the tab in view, to compare or keep both on screen' },
    path: S('With what=files: one file of the session, relative to its folder'),
  },
  required: ['what'],
  readOnly: true, // shows the owner what they can already open; changes and sends nothing
  parentOnly: true,
  summary: (i) => `Open ${String(i.what ?? 'a tab').replace('_', ' ')}${strOf(i.ref) ? ` ${strOf(i.ref)}` : ''}`,
  async run(i, c) {
    if (c.turn.source !== 'user') throw new Error('Tabs open only while the owner is talking with you. Say what there is to see instead.')
    const agentId = c.t.agent.id, what = i.what, ref = strOf(i.ref)
    const send = (o: ReturnType<typeof sessionTab>): string => { publishTab(c.ctx, { agentId, ...o, ...(i.split === true ? { split: true } : {}) }); return `Opened "${o.title}" ${i.split === true ? 'side by side with the tab in view' : 'beside the chat'}.` }
    if (what === 'open_tab') {
      if (!ref) throw new Error('"ref" is required: words of the open tab\'s title or address.')
      send({ kind: 'find', ref: ref.slice(0, 200), title: ref.slice(0, 80) })
      return `Asked the app to switch to the open tab matching "${ref.slice(0, 80)}". If none matches, the owner is told so and nothing changes.` // tabs live in the app; the server does not know them
    }
    if (what === 'layout') {
      const l = ref?.toLowerCase()
      if (!l || !Object.hasOwn(STAGE_LAYOUTS, l)) throw new Error(`"ref" is one of ${Object.keys(STAGE_LAYOUTS).join(', ')}.`)
      publishTab(c.ctx, { agentId, kind: 'layout', ref: l, title: l })
      return `Asked the app for the ${l} layout.`
    }
    if (what === 'file') {
      if (!ref) throw new Error('"ref" is required: the path or id of the file.')
      let f: ReturnType<typeof findFile>
      try { f = findFile(c, { path: ref }) } catch (e) { try { f = findFile(c, { id: ref }) } catch { throw e } }
      return send({ kind: 'file', ref: `file:${f.id}`, title: f.name, item: { type: 'file', id: f.id, title: f.name } })
    }
    if (what === 'page') { const cv = findCanvas(c, ref); return send({ kind: 'canvas', ref: `canvas:${cv.id}`, title: cv.title, item: { type: 'canvas', id: cv.id, title: cv.title, version: cv.version } }) }
    if (what === 'panel') return send(panelTab(agentId, ref))
    if (!isSessionView(what)) throw new Error(`"what" is one of ${WHAT.join(', ')}.`)
    const p = pickSession(c.ctx, agentId, ref, { sleeping: true })
    if ('ask' in p) throw new Error(p.ask)
    return send(sessionTab(p.s, what, strOf(i.path)))
  },
}

/** Lets a Bot put something it can already read in front of the owner, as a Stage tab. Coding sessions get the same through their own tools (claude-code/sessiontools.ts). */
const showtab: PluginManifest = {
  id: 'showtab', name: 'Show in a tab', icon: 'panel', version: '1.0.0',
  description: 'Lets a Bot open files, pages, coding sessions, diffs and panels as tabs beside the chat, switch between open tabs and split the screen',
  routes: tabRoutes,
  tools: [showTab], hot: ['show_tab'], outbound: [], defaultEnabled: true, childExcluded: true,
}
export default showtab
