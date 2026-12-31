import { searchSettings, SETTINGS_PAGE_LABELS, type ModelInfo, type SettingsEntry } from '@tabs/protocol'
import { allProviders } from '../../providers/keys.js'
import { S, type ToolDef } from '../../tools/types.js'
import type { WidgetType } from '../types.js'

export const CONTROLS = 'chatprefs.controls'
const SHOW = ['model', 'effort', 'permissions'] as const
type Show = (typeof SHOW)[number]
export interface ControlsCard { agentId: string; title: string; show: Show[]; suggest?: { model: string; label: string }; setting?: { id: string; label: string; page: string; target: string } }

const words = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim()

/** The Bot editor's tabs (desktop lib/nav.ts botTabOf). The registry also files rows under sections of its General tab. */
const BOT_TABS = new Set(['general', 'permissions', 'model', 'proactivity', 'memory', 'routines', 'computer'])

/** The settings row that the words (or the id) name, as a link the app can open. A row only Dev mode or a Mac shows is left out: the button would lead nowhere. */
export function settingLink(q: string, mac = process.platform === 'darwin'): ControlsCard['setting'] {
  const e = searchSettings(q).find((x: SettingsEntry) => x.tier !== 'dev' && (mac || !x.macOnly))
  if (!e) return undefined
  const bot = e.target.startsWith('bot/'), tab = e.target.slice(4)
  return { id: e.id, label: e.label, page: bot ? 'Bot settings' : `Settings > ${SETTINGS_PAGE_LABELS[e.target as keyof typeof SETTINGS_PAGE_LABELS] ?? e.target}`, target: bot ? `bot:${BOT_TABS.has(tab) ? tab : 'general'}` : `settings:${e.target}#${e.id}` }
}

/** One connected model by its id or by words of its name; undefined when none or more than one fits. */
export function modelByName(list: ModelInfo[], q: string): ModelInfo | undefined {
  const want = norm(q)
  const exact = list.filter((m) => m.id === q || norm(m.label) === want)
  if (exact.length) return exact[0]
  const hits = list.filter((m) => want.split(' ').every((w) => norm(`${m.label} ${m.id}`).split(' ').includes(w)))
  return hits.length === 1 ? hits[0] : undefined
}

export const controlsWidget: WidgetType = {
  parse(v) {
    const d = (v ?? {}) as Partial<ControlsCard>
    if (typeof d.agentId !== 'string' || !Array.isArray(d.show) || !d.show.every((s) => SHOW.includes(s))) throw new Error('Not a controls card')
    if (!d.show.length && !d.setting) throw new Error('The card shows nothing')
    return d
  },
  // The controls save through the same owner routes as the message box. This only puts the card away.
  actions: { done: { run: async () => ({ state: 'done', note: 'Closed' }) } },
}

export const showControls: ToolDef = {
  name: 'show_controls',
  description: "Post a card where the owner switches this chat's model, thinking effort or permission mode, or opens one setting. Use it when they want to change one of these or ask where it is. Only their click changes anything: never say it is changed.",
  properties: {
    show: { type: 'array', items: { type: 'string', enum: [...SHOW] }, description: 'Which controls; [] for only a setting' },
    model: S('A model to offer as a one-tap switch, by name; "" for none'),
    setting: S('Words for one other setting to link to, e.g. "message box"; "" for none'),
    title: S('What the card is for, short'),
  },
  required: ['show', 'model', 'setting', 'title'], // "" and [] mean unset, as in show_tab: optional ones cost the strict budget
  readOnly: true, // it only posts a card for the owner
  parentOnly: true,
  summary: (i) => `Show controls${words(i.title, 80) ? `: ${words(i.title, 80)}` : ''}`,
  async run(i, c) {
    if (c.turn.source !== 'user') throw new Error('This card is only for a chat with the owner. Say what you would change instead.')
    const show = SHOW.filter((s) => Array.isArray(i.show) && i.show.includes(s))
    const wantModel = words(i.model, 200), wantSetting = words(i.setting, 100)
    let suggest: ControlsCard['suggest']
    if (wantModel) {
      const models = (await allProviders(c.ctx)).flatMap((p) => p.models.filter((m) => m.pays === 'plan' || p.connected))
      const m = modelByName(models, wantModel)
      if (!m) throw new Error(`No single connected model matches "${wantModel}". Connected: ${models.map((x) => x.label).slice(0, 30).join(', ') || 'none'}.`)
      suggest = { model: m.id, label: m.label }
      if (!show.includes('model')) show.unshift('model')
    }
    const setting = wantSetting ? settingLink(wantSetting) : undefined
    if (wantSetting && !setting) throw new Error(`No setting matches "${wantSetting}". Try fewer words, or look it up in the boathouse-guide skill.`)
    if (!show.length && !setting) throw new Error('Name at least one control in "show", or a "setting".')
    const title = words(i.title, 120) || 'Change this chat'
    const card: ControlsCard = { agentId: c.t.agent.id, title, show, ...(suggest ? { suggest } : {}), ...(setting ? { setting } : {}) }
    if (!c.widget(CONTROLS, card, `${title}. Open this chat in Tabs on your computer to change it.`)) return 'No card was shown (no owner view here). Say in words where to change it.'
    return `Card shown${setting ? ` with a link to ${setting.page} > ${setting.label}` : ''}. Nothing has changed yet: the owner decides.`
  },
}
