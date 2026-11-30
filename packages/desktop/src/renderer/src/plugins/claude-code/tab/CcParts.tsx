import type { CodeSession } from '@boathouse/protocol'
import { Icon } from '../../../components/icons'
import { Button, Tip } from '../../../ui'
import { usd } from '../text'
import { capped, visible } from './clean'
import { PlainMarkdown } from './PlainMarkdown'
import { contextChip, costTip, rateChip } from './claude'

/** Quiet facts on the composer bar and the header that Claude Code reports: context use, plan limits, cost with tokens, its suggestion and the owner's status line. */

export function ContextChip({ c }: { c: CodeSession['context'] }) {
  const v = contextChip(c)
  if (!v) return null
  return <Tip label={v.tip}><span className={`ct-chip ct-ctx tnum${v.warn ? ' warn' : ''}`} data-testid="ct-context" tabIndex={0}>{v.text}</span></Tip>
}

export function CostChip({ s }: { s: Pick<CodeSession, 'costUsd' | 'tokens'> }) {
  if (!(s.costUsd > 0)) return null
  return <Tip label={costTip(s.tokens)}><span className="ct-chip ct-cost tnum" data-testid="ct-cost" tabIndex={0}>{usd(s.costUsd)}</span></Tip>
}

export function RateChip({ r }: { r: CodeSession['rateLimit'] }) {
  const v = rateChip(r)
  if (!v) return null
  return <Tip label={v.tip}><span className="ct-chip ct-rate" data-testid="ct-rate" data-status={r?.status} tabIndex={0}><Icon name="warn" size={12} />{v.text}</span></Tip>
}

/** Show the suggestion only while the box is empty and no turn runs. */
export const showSuggestion = (s: Pick<CodeSession, 'suggestion'>, text: string, running: boolean): boolean => !!s.suggestion?.trim() && !text.trim() && !running

/** Claude Code's suggested next prompt: one click puts it in the box (never sends it). */
export function SuggestionChip({ text, onPick }: { text: string; onPick(text: string): void }) {
  return (
    <div className="ct-suggest-row">
      <Button variant="ghost" size="sm" className="ct-suggest" data-testid="ct-suggest" aria-label={`Use the suggestion: ${text}`} onClick={() => onPick(text)}><span className="ct-suggest-k">Suggested</span><span className="ct-suggest-text truncate">{visible(text)}</span></Button>
    </div>
  )
}

/** The owner's own Claude Code status line, as it last printed. */
export function StatusLine({ text }: { text: string }) {
  return <div className="ct-row ct-statusline" data-testid="ct-statusline"><span className="truncate">{visible(text)}</span></div>
}

/** The assistant's text of the turn in flight (token streaming): the look of a text row, announced politely; the finished text event replaces it. */
export function PartialRow({ text }: { text: string }) {
  return <div className="ct-text ct-partial" data-streaming="true" aria-live="polite" data-testid="ct-partial"><PlainMarkdown text={visible(capped(text))} /></div>
}
