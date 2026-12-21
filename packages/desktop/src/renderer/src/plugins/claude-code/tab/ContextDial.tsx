import type { CodeSession } from '@boathouse/protocol'
import { useState } from 'react'
import { ContextBreakdown } from '../../../components/ContextBar'
import { ContextRing } from '../../../components/ContextRing'
import { codeDial } from '../../../lib/contextRing'
import { t, localeTag } from '../../../../../shared/i18n'

/** The coding composer's context ring with the same hover breakdown as a Bot's (ContextBar): Claude Code's own `/context` categories when it has reported them, else the total. A press pins it; Escape or focus leaving closes it. */
export function ContextDial({ context }: { context: CodeSession['context'] }) {
  const [hover, setHover] = useState(false)
  const [open, setOpen] = useState(false)
  const dial = codeDial(context)
  if (!dial || !context) return null
  const parts = context.breakdown ?? []
  const total = Math.max(context.tokens, parts.reduce((a, b) => a + (b.kind ? 0 : b.tokens), 0), 1) // the buffer and free space are not used
  return (
    <ContextRing pct={dial.pct} expanded={open} popup="dialog" data-testid="ct-context" onPress={() => setOpen((v) => !v)}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false) }}>
      {(open || hover) && (
        <div className="ctx-pop g-surface" role="dialog" aria-label={t('Context breakdown')}>
          <div className="ctx-head"><strong>{t('Context {pct}% full', { pct: dial.pct })}</strong><span>{`${context.tokens.toLocaleString(localeTag())} / ${context.max.toLocaleString(localeTag())} tokens`}</span></div>
          {parts.length > 0 && <ContextBreakdown breakdown={parts} total={total} />}
          {context.cachedPct !== undefined && <div className="ctx-cached">{t('Cached: {cachedPct}%', { cachedPct: context.cachedPct })}</div>}
          <p className="ctx-note">{parts.some((p) => p.kind === 'buffer') ? t('Claude Code reserves the autocompact buffer and compacts the conversation when it fills; /compact does it now.') : t('Claude Code compacts the conversation on its own when it is nearly full; /compact does it now.')}</p>
        </div>
      )}
    </ContextRing>
  )
}
