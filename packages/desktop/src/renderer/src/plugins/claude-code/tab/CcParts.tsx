import type { CodeSession } from '@boathouse/protocol'
import { memo } from 'react'
import { streamBlocks } from './streamBlocks'
import { Icon } from '../../../components/icons'
import { Button, Tip } from '../../../ui'
import { usd } from '../text'
import { capped, visible } from './clean'
import { PlainMarkdown } from './PlainMarkdown'
import { contextChip, rateChip } from './claude'
import { t } from '../../../../../shared/i18n'

/** Quiet facts on the composer bar and the header that Claude Code reports: context use, plan limits, cost with tokens, its suggestion and the owner's status line. */

/** Cost and context window as one quiet item ("$11.74 · 3%"); the plan limit shows as a warn colour and icon, never its own text. Details sit in the tooltip. */
export function UsageChip({ s }: { s: Pick<CodeSession, 'costUsd' | 'tokens' | 'context' | 'rateLimit'> }) {
  const ctx = contextChip(s.context), rate = rateChip(s.rateLimit), cost = s.costUsd > 0
  if (!ctx && !rate && !cost) return null
  const text = [cost && usd(s.costUsd), ctx && `${Math.round(s.context!.pct)}%`].filter(Boolean).join(' \u00b7 ')
  const tip = [ctx && `Context window: ${ctx.tip}`, cost && 'Cost so far'].filter(Boolean).join('\n')
  return <Tip label={tip}><span className={`ct-chip ct-usage tnum${ctx?.warn || rate ? ' warn' : ''}`} data-testid="ct-usage" data-status={s.rateLimit?.status} tabIndex={0}>{rate && <Icon name="warn" size={12} />}{text && <span className="truncate">{text}</span>}</span></Tip>
}

/** Show the suggestion only while the box is empty and no turn runs. */
export const showSuggestion = (s: Pick<CodeSession, 'suggestion'>, text: string, running: boolean): boolean => !!s.suggestion?.trim() && !text.trim() && !running

/** Claude Code's suggested next prompt: one click puts it in the box (never sends it). */
export function SuggestionChip({ text, onPick }: { text: string; onPick(text: string): void }) {
  return (
    <div className="ct-suggest-row">
      <Button variant="ghost" size="sm" className="ct-suggest" data-testid="ct-suggest" aria-label={`Use the suggestion: ${text}`} onClick={() => onPick(text)}><span className="ct-suggest-k">{t('Suggested')}</span><span className="ct-suggest-text truncate">{visible(text)}</span></Button>
    </div>
  )
}

/** The owner's own Claude Code status line, as it last printed. */
export function StatusLine({ text }: { text: string }) {
  return <div className="ct-row ct-statusline" data-testid="ct-statusline"><span className="truncate">{visible(text)}</span></div>
}

/** A settled block of a streaming reply: same text, same DOM, never re-parsed. */
const Block = memo(function Block({ text }: { text: string }) { return <PlainMarkdown text={text} /> })

/** The assistant's text of the turn in flight (token streaming): the look of a text row, announced politely; the finished text event replaces it. Only the block being written re-parses per token (streamBlocks). */
export function PartialRow({ text }: { text: string }) {
  const { done, tail } = streamBlocks(visible(capped(text)))
  const blocks = tail.trim() ? [...done, tail] : done
  // One component for settled blocks and the tail: the tail settling keeps its element (no remount, no replayed fade).
  return <div className="ct-text ct-partial" data-streaming="true" aria-live="polite" data-testid="ct-partial">{blocks.map((b, i) => <Block key={i} text={b} />)}</div>
}
