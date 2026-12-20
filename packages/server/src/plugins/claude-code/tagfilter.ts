import { hasHiddenTag, parseHiddenTags } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { sessions } from './store.js'

/** Sessions the owner chose to hide with tags (Settings > Coding > Sessions list): those carrying a listed tag, and every helper session and side chat under one. Empty while the switch is off. */
export function hiddenSessionIds(ctx: Ctx): Set<string> {
  const v = (k: string): unknown => ctx.settings.pluginSetting('claude-code', k)
  const out = new Set<string>()
  if (v('hideTaggedThreads') !== true) return out
  const hidden = parseHiddenTags(v('hiddenThreadTags'))
  if (!hidden.length) return out
  const all = sessions(ctx).list()
  for (const s of all) if (hasHiddenTag(s.tags, hidden)) out.add(s.id)
  for (let grew = out.size > 0; grew;) {
    grew = false
    for (const s of all) {
      const up = s.delegatedBy ?? s.sideOf?.sessionId
      if (up && out.has(up) && !out.has(s.id)) { out.add(s.id); grew = true }
    }
  }
  return out
}
