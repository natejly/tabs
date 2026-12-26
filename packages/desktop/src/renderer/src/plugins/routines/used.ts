import { formatTokens, formatUsd } from '../../lib/format'
import { routeName } from '../../lib/usageView'
import { t } from '../../../../shared/i18n'

/** GET /api/routines/:id/usage. */
export interface UsedPart { payer: string; tokens: number; metered: boolean; usd: number | null }
export interface RoutineUsed { last: UsedPart[]; month: UsedPart[] }

/** "$0.04 · OpenAI key", or "12.3k tokens · Claude plan": money only where money is charged. */
export const usedLine = (parts: UsedPart[]): string =>
  parts.map((p) => `${p.metered && p.usd !== null ? formatUsd(p.usd) : `${formatTokens(p.tokens)} ${t('tokens')}`} · ${routeName(p.payer)}`).join(', ')
